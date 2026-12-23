import * as THREE from 'three'
import { lerp } from './random'

export interface LightState {
  x: number
  z: number
  /** 光来向的水平角，弧度 */
  azimuth: number
  /** 光斑半径，世界单位 */
  size: number
  /** 0..1 */
  brightness: number
  isDay: boolean
}

export const DEFAULT_LIGHT: LightState = {
  x: 0.6, z: 1.2, azimuth: 2.35, size: 5.2, brightness: 0.55, isDay: false,
}

const NIGHT = { background: '#262747', sky: '#7488c8', ground: '#3b2f6b', ambient: 1.35, moon: '#8fb0e8', moonPower: 0.75 }
const DAY = { background: '#4b4c78', sky: '#b4c4e8', ground: '#6a5a8c', ambient: 1.9, moon: '#ffe9c4', moonPower: 1.7 }

/** 主光是一盏跟随 state 的暖色聚光灯；平行光只负责给暗部留形体。 */
export class Lighting {
  state: LightState = { ...DEFAULT_LIGHT }
  private shown: LightState = { ...DEFAULT_LIGHT }
  private dayness = 0
  private settled = false
  private readonly hemisphere = new THREE.HemisphereLight()
  private readonly moon = new THREE.DirectionalLight()
  private readonly lamp = new THREE.SpotLight('#ffe6a0')
  private readonly background = new THREE.Color()

  constructor(scene: THREE.Scene) {
    scene.background = this.background
    // 物理衰减会让光斑亮度随灯高变化，这里要的是舞台灯式的恒定亮度
    this.lamp.decay = 0
    this.lamp.penumbra = 1
    this.lamp.castShadow = true
    this.lamp.shadow.mapSize.set(2048, 2048)
    this.lamp.shadow.bias = -0.0008
    this.lamp.shadow.normalBias = 0.03
    this.lamp.shadow.radius = 5
    this.moon.castShadow = true
    this.moon.shadow.mapSize.set(2048, 2048)
    this.moon.shadow.bias = -0.0008
    this.moon.shadow.normalBias = 0.04
    this.moon.shadow.radius = 6
    Object.assign(this.moon.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 50 })
    scene.add(this.hemisphere, this.moon, this.moon.target, this.lamp, this.lamp.target)
    this.apply()
  }

  change(patch: Partial<LightState>) {
    Object.assign(this.state, patch)
    this.settled = false
  }

  /** 缓动到目标状态，返回本帧光照是否变化（调用方据此刷新阴影）。 */
  update(delta: number) {
    if (this.settled) return false
    const k = 1 - Math.exp(-delta * 9)
    const { state, shown } = this
    const turn = Math.atan2(Math.sin(state.azimuth - shown.azimuth), Math.cos(state.azimuth - shown.azimuth))
    const day = (state.isDay ? 1 : 0) - this.dayness
    const remaining = Math.abs(turn) + Math.abs(day) + Math.hypot(state.x - shown.x, state.z - shown.z) +
      Math.abs(state.size - shown.size) + Math.abs(state.brightness - shown.brightness)
    this.settled = remaining < 0.002
    const step = this.settled ? 1 : k
    shown.azimuth += turn * step
    this.dayness += day * step
    for (const key of ['x', 'z', 'size', 'brightness'] as const) {
      shown[key] = lerp(shown[key], state[key], step)
    }
    this.apply()
    return true
  }

  private apply() {
    const { shown, dayness, lamp, moon, hemisphere } = this
    const mix = (a: string, b: string) => new THREE.Color(a).lerp(new THREE.Color(b), dayness)
    const [dx, dz] = [Math.cos(shown.azimuth), Math.sin(shown.azimuth)]
    const height = 15
    const offset = 8
    lamp.target.position.set(shown.x, 0, shown.z)
    lamp.position.set(shown.x + dx * offset, height, shown.z + dz * offset)
    lamp.angle = Math.atan((shown.size * 1.35) / Math.hypot(height, offset))
    lamp.intensity = lerp(1.5, 12, shown.brightness) * lerp(1, 0.75, dayness)
    moon.position.set(dx * 14, 20, dz * 14)
    moon.color = mix(NIGHT.moon, DAY.moon)
    moon.intensity = lerp(NIGHT.moonPower, DAY.moonPower, dayness)
    hemisphere.color = mix(NIGHT.sky, DAY.sky)
    hemisphere.groundColor = mix(NIGHT.ground, DAY.ground)
    hemisphere.intensity = lerp(NIGHT.ambient, DAY.ambient, dayness)
    this.background.copy(mix(NIGHT.background, DAY.background))
  }
}
