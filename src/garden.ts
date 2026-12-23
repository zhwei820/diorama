import * as THREE from 'three'
import { Ambience } from './ambience'
import { IslandShape } from './island'
import { type Item, ItemLayer, VARIANTS } from './items'
import { DEFAULT_LIGHT, Lighting } from './lighting'
import { GroundMask } from './mask'
import { uniforms } from './materials'
import { lerp, randomSeed } from './random'
import { furnishIsland, pickBushVariant, spin } from './scenery'
import { type SavedGarden } from './storage'
import { Terrain } from './terrain'
import { type Settings, type ToolId } from './tools'

const HISTORY_LIMIT = 30
const FIRST_ISLAND = 20261223

interface Snapshot {
  islandSeed: number
  ground: Uint8Array
  items: Item[]
}

type Point = { x: number; z: number }

const secondsNow = () => performance.now() / 1000

/** 岛上所有可编辑内容的唯一入口：笔触、撤销、换岛、存读档。 */
export class Garden {
  readonly lighting: Lighting
  private shape = new IslandShape(FIRST_ISLAND)
  private readonly mask = new GroundMask()
  private readonly terrain: Terrain
  private readonly items: ItemLayer
  private readonly ambience: Ambience
  private history: Snapshot[] = []
  private lastStamp: Point | null = null
  onEdited = () => {}

  constructor(scene: THREE.Scene, private settings: Settings) {
    uniforms.uMask.value = this.mask.texture
    this.lighting = new Lighting(scene)
    this.terrain = new Terrain(scene)
    this.items = new ItemLayer(scene, () => this.shape)
    this.ambience = new Ambience(scene)
  }

  startFresh() {
    this.moveToIsland(FIRST_ISLAND)
    this.items.replaceAll(furnishIsland(this.shape, this.mask), secondsNow())
  }

  load(saved: SavedGarden) {
    this.moveToIsland(saved.islandSeed)
    this.mask.restore(saved.ground, this.shape)
    this.mask.showImmediately()
    this.items.replaceAll(saved.items, secondsNow())
    this.lighting.change(saved.light)
  }

  capture(): SavedGarden {
    return { ...this.takeSnapshot(), light: { ...this.lighting.state }, settings: this.settings }
  }

  contains(point: Point) {
    return this.shape.contains(point.x, point.z)
  }

  changeIsland() {
    this.pushHistory()
    this.moveToIsland(randomSeed())
    this.items.replaceAll(furnishIsland(this.shape, this.mask), secondsNow())
    this.onEdited()
  }

  /** 返回 false 表示没有可撤销的步骤。 */
  undo() {
    const last = this.history.pop()
    if (!last) return false
    if (last.islandSeed !== this.shape.seed) this.moveToIsland(last.islandSeed)
    this.mask.restore(last.ground, this.shape)
    this.items.replaceAll(last.items)
    this.onEdited()
    return true
  }

  beginStroke(tool: ToolId, point: Point) {
    if (tool !== 'light') this.pushHistory()
    this.lastStamp = null
    this.continueStroke(tool, point)
  }

  /** 沿上一个落点到当前点补齐，快速拖动时笔触也不断。 */
  continueStroke(tool: ToolId, point: Point) {
    const spacing = this.spacingOf(tool)
    if (!this.lastStamp) {
      this.stamp(tool, point)
      this.lastStamp = point
      return
    }
    if (spacing === Infinity) return
    const from = this.lastStamp
    const steps = Math.floor(Math.hypot(point.x - from.x, point.z - from.z) / spacing)
    for (let i = 1; i <= steps; i++) {
      const t = i / Math.max(1, steps)
      const next = { x: lerp(from.x, point.x, t), z: lerp(from.z, point.z, t) }
      this.stamp(tool, next)
      this.lastStamp = next
    }
  }

  endStroke() {
    this.lastStamp = null
    this.onEdited()
  }

  reduceDetail() {
    return this.terrain.reduceGrass()
  }

  resize(heightPx: number, fov: number) {
    this.ambience.resize(heightPx, fov)
  }

  /** 返回阴影是否需要重算。 */
  update(time: number, delta: number) {
    uniforms.uTime.value = time
    uniforms.uWind.value = lerp(uniforms.uWind.value, this.settings.wind.strength, Math.min(1, delta * 3))
    this.ambience.update(time)
    this.mask.update()
    const isGrowing = this.items.update(secondsNow())
    const isLightMoving = this.lighting.update(delta)
    return isGrowing || isLightMoving || this.takeShadowRequest()
  }

  private shadowRequested = true

  private takeShadowRequest() {
    const requested = this.shadowRequested
    this.shadowRequested = false
    return requested
  }

  private moveToIsland(seed: number) {
    this.shape = new IslandShape(seed)
    this.terrain.rebuild(this.shape)
    this.ambience.rebuild(this.shape)
    this.shadowRequested = true
  }

  private takeSnapshot(): Snapshot {
    return { islandSeed: this.shape.seed, ground: this.mask.snapshot(), items: this.items.all }
  }

  private pushHistory() {
    this.history.push(this.takeSnapshot())
    if (this.history.length > HISTORY_LIMIT) this.history.shift()
  }

  private spacingOf(tool: ToolId) {
    const s = this.settings
    const spacing: Record<ToolId, number> = {
      grass: s.grass.brush * 0.3,
      path: s.path.width * 0.3,
      water: s.water.width * 0.3,
      erase: s.erase.brush * 0.3,
      flower: s.flower.brush * 0.55,
      bush: s.bush.size * 0.95,
      rock: s.rock.size * 1.35,
      tree: Infinity,
      light: 0.02,
      wind: Infinity,
    }
    return spacing[tool]
  }

  private stamp(tool: ToolId, { x, z }: Point) {
    this.shadowRequested = true
    const s = this.settings
    const stampers: Record<ToolId, () => void> = {
      grass: () => this.mask.paint('grass', { x, z, radius: s.grass.brush, length: s.grass.length }),
      path: () => this.carve('path', x, z, s.path.width),
      water: () => this.carve('water', x, z, s.water.width),
      erase: () => {
        this.mask.paint('clear', { x, z, radius: s.erase.brush })
        this.items.removeWithin(x, z, s.erase.brush, ['tree', 'bush', 'rock', 'flower'])
      },
      flower: () => this.scatterFlowers(x, z),
      bush: () => this.place({ kind: 'bush', x, z, scale: s.bush.size * lerp(0.85, 1.15, Math.random()), rotation: spin(Math.random), variant: pickBushVariant(Math.random) }),
      rock: () => this.place({ kind: 'rock', x, z, scale: s.rock.size * lerp(0.8, 1.2, Math.random()), rotation: spin(Math.random), variant: Math.floor(Math.random() * VARIANTS.rock) }),
      tree: () => this.plantTree(x, z),
      light: () => this.lighting.change({ x, z }),
      wind: () => {},
    }
    stampers[tool]()
  }

  private carve(ground: 'path' | 'water', x: number, z: number, radius: number) {
    this.mask.paint(ground, { x, z, radius })
    this.items.removeWithin(x, z, radius * 0.8, ['flower', 'bush'])
  }

  private place(draft: Omit<Item, 'id'>) {
    if (!this.shape.contains(draft.x, draft.z, 0.15)) return
    this.items.add([draft], secondsNow())
  }

  private plantTree(x: number, z: number) {
    const { size, kind, leaf, fullness } = this.settings.tree
    this.place({
      kind: 'tree', x, z, scale: size, rotation: spin(Math.random), variant: 0,
      tree: { kind: kind === 0 ? 'pine' : 'broadleaf', leaf, fullness, seed: randomSeed() },
    })
  }

  private scatterFlowers(x: number, z: number) {
    const { brush, size, color } = this.settings.flower
    const attempts = Math.ceil(2 + brush * 5)
    const drafts: Omit<Item, 'id'>[] = []
    for (let i = 0; i < attempts; i++) {
      const angle = Math.random() * Math.PI * 2
      const distance = Math.sqrt(Math.random()) * brush
      const [px, pz] = [x + Math.cos(angle) * distance, z + Math.sin(angle) * distance]
      const isBlocked = !this.shape.contains(px, pz, 0.1) || this.mask.isWater(px, pz) ||
        this.items.hasNear('flower', px, pz, 0.17 * size)
      if (isBlocked) continue
      drafts.push({ kind: 'flower', x: px, z: pz, scale: size * lerp(0.75, 1.15, Math.random()), rotation: spin(Math.random), variant: color })
    }
    if (drafts.length) this.items.add(drafts, secondsNow())
  }

  resetLight() {
    const { size, brightness, x, z, azimuth } = DEFAULT_LIGHT
    this.lighting.change({ size, brightness, x, z, azimuth })
    this.onEdited()
  }
}
