import { Brush } from './brush'
import { Garden } from './garden'
import { Stage } from './stage'
import { loadGarden, saveGarden, type SavedGarden } from './storage'
import { type ActionId, CURSOR_RADIUS, DEFAULT_SETTINGS, type ToolId } from './tools'
import { Ui } from './ui'

const SAVE_DELAY_MS = 800
const SLOW_FRAME_SECONDS = 1 / 32
const PROBE_FRAMES = 90

const canvas = document.querySelector<HTMLCanvasElement>('#stage')!
const settings = structuredClone(DEFAULT_SETTINGS)
const stage = new Stage(canvas)
const garden = new Garden(stage.scene, settings)
let activeTool: ToolId | null = null
let saveTimer = 0

const ui = new Ui(document.querySelector<HTMLElement>('#ui')!, settings, () => garden.lighting.state, {
  onTool: (tool) => { activeTool = tool },
  onAction: (action) => ACTIONS[action](),
  onSetting: (tool) => {
    if (tool === 'light') garden.lighting.change(settings.light)
    scheduleSave()
  },
  onAzimuth: (azimuth) => {
    garden.lighting.change({ azimuth })
    scheduleSave()
  },
  onResetLight: () => {
    garden.resetLight()
    Object.assign(settings.light, DEFAULT_SETTINGS.light)
    ui.renderPanel()
  },
})

const ACTIONS: Record<ActionId, () => void> = {
  undo: () => { if (!garden.undo()) ui.toast('没有可以撤销的了') },
  daynight: () => {
    const isDay = !garden.lighting.state.isDay
    garden.lighting.change({ isDay })
    ui.showDay(isDay)
    scheduleSave()
  },
  island: () => {
    garden.changeIsland()
    ui.toast('换了一座新岛，按 Z 可以回到原来那座')
  },
}

const brush = new Brush(canvas, stage.camera, stage.scene, {
  canPaint: () => activeTool !== null && activeTool !== 'wind',
  isInside: (point) => garden.contains(point),
  begin: (point) => {
    ui.hideHint()
    garden.beginStroke(activeTool!, point)
  },
  move: (point) => { if (activeTool) garden.continueStroke(activeTool, point) },
  end: () => garden.endStroke(),
})

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    saveGarden(garden.capture()).catch((error) => {
      console.error('自动保存失败', error)
      ui.toast('自动保存失败，刷新后可能丢失改动')
    })
  }, SAVE_DELAY_MS)
}

async function openGarden() {
  let saved: SavedGarden | null = null
  try {
    saved = await loadGarden()
    if (saved) garden.load(saved)
  } catch (error) {
    console.error('存档无法读取，改为新岛', error)
    ui.toast('存档无法读取，已打开新岛')
    saved = null
  }
  if (!saved) {
    garden.startFresh()
    return
  }
  for (const key of Object.keys(settings) as ToolId[]) Object.assign(settings[key], saved.settings[key])
  ui.showDay(saved.light.isDay)
}

/** 连续统计帧时间，太慢就先降分辨率、再减草。 */
function createPerformanceGuard() {
  let frames = 0
  let elapsed = 0
  let hasReducedResolution = false
  let isExhausted = false
  return (delta: number) => {
    // 切后台再回来的那一帧不算慢
    if (isExhausted || delta > 0.5) return
    frames++
    elapsed += delta
    if (frames < PROBE_FRAMES) return
    const isSlow = elapsed / frames > SLOW_FRAME_SECONDS
    frames = 0
    elapsed = 0
    if (!isSlow) return
    if (!hasReducedResolution) {
      hasReducedResolution = true
      stage.reduceResolution()
    } else {
      isExhausted = !garden.reduceDetail()
    }
    console.info('帧率偏低，已自动降低画质')
  }
}

function startLoop() {
  const guardPerformance = createPerformanceGuard()
  let last = performance.now()
  const frame = (now: number) => {
    const delta = Math.max(0, (now - last) / 1000)
    last = now
    guardPerformance(delta)
    brush.update(activeTool ? Math.max(0.001, CURSOR_RADIUS[activeTool](settings)) : 1)
    stage.render(garden.update(now / 1000, Math.min(delta, 0.1)), delta)
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

garden.onEdited = scheduleSave
stage.onResize = (height, fov) => garden.resize(height, fov)
stage.resize()
await openGarden()
startLoop()
if (import.meta.env.DEV) Object.assign(window, { __garden: garden, __stage: stage })
