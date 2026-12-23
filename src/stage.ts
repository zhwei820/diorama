import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'

const FOV = 26

/** 渲染器、镜头与后期。 */
export class Stage {
  readonly scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(FOV, 1, 1, 200)
  private readonly renderer: THREE.WebGLRenderer
  private readonly composer: EffectComposer
  private readonly controls: OrbitControls
  private pixelRatio = Math.min(window.devicePixelRatio, 2)
  onResize: (heightPx: number, fov: number) => void = () => {}

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' })
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.shadowMap.enabled = true
    // 阴影只在物件或光变化时重算，静止画面省下两张 2048 的阴影图
    this.renderer.shadowMap.autoUpdate = false
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    this.composer = new EffectComposer(this.renderer, target)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.42, 0.55, 1.05))
    this.composer.addPass(new OutputPass())
    this.controls = this.createControls(canvas)
    window.addEventListener('resize', () => this.resize())
  }

  render(shadowsDirty: boolean, delta: number) {
    this.controls.update()
    if (shadowsDirty) this.renderer.shadowMap.needsUpdate = true
    this.composer.render(delta)
  }

  reduceResolution() {
    this.pixelRatio = Math.max(1, this.pixelRatio * 0.75)
    this.resize()
  }

  resize() {
    const { innerWidth: width, innerHeight: height } = window
    this.camera.aspect = width / height
    this.camera.fov = FOV
    // 窄屏按宽度适配，否则岛的两侧会被裁掉
    if (this.camera.aspect < 1.5) {
      this.camera.fov = Math.min(70, (2 * 180 / Math.PI) * Math.atan(Math.tan((FOV * Math.PI) / 360) * (1.5 / this.camera.aspect)))
    }
    // 画面中心下移一点，给底部工具栏让位
    this.camera.setViewOffset(width, height, 0, height * 0.035, width, height)
    this.camera.updateProjectionMatrix()
    this.renderer.setPixelRatio(this.pixelRatio)
    this.renderer.setSize(width, height, false)
    this.composer.setPixelRatio(this.pixelRatio)
    this.composer.setSize(width, height)
    this.onResize(height * this.pixelRatio, this.camera.fov)
  }

  private createControls(canvas: HTMLCanvasElement) {
    this.camera.position.set(0, 23, 29.5)
    const controls = new OrbitControls(this.camera, canvas)
    controls.target.set(0, 0.6, 0)
    controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE }
    controls.enableDamping = true
    controls.dampingFactor = 0.08
    controls.minDistance = 11
    controls.maxDistance = 52
    controls.minPolarAngle = 0.35
    controls.maxPolarAngle = 1.45
    controls.zoomSpeed = 0.7
    return controls
  }
}
