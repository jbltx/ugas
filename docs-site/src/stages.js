import * as T from 'three'
import { environment, finishingPass } from './scenes/lighting.js'
import { finishes } from './scenes/kit.js'
import { adaptiveQuality, renderRatio } from './scenes/quality.js'

const scenes = {
  action: { file: 'alpine', load: () => import('./scenes/dash.js'), height: 5, min: 1.9, max: 3 },
  racing: { file: 'mesa', load: () => import('./scenes/rally.js'), min: 1.2, max: 2.2 },
  puzzle: { file: 'vault', load: () => import('./scenes/grove.js'), height: 64 / 9, min: 1, max: 1.5 },
  strategy: { file: 'pass', load: () => import('./scenes/pass.js'), height: 10, min: 1.72, max: 1856 / 832 },
}

export async function mount(stage, id) {
  const config = scenes[id],
    canvas = stage.querySelector('canvas')
  const preference = matchMedia('(prefers-color-scheme: dark)')
  function isDark() {
    const theme = document.documentElement.dataset.theme
    return theme === 'system' ? preference.matches : theme === 'dark'
  }
  const loader = new T.TextureLoader()
  const art = new Map()
  function background(dark) {
    if (!art.has(dark))
      art.set(dark, loader.loadAsync('assets/scenes/' + config.file + (dark ? '-noire' : '') + '.webp'))
    return art.get(dark)
  }
  const initial = isDark()
  const [{ build }, first] = await Promise.all([config.load(), background(initial)])
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false })
  const sample = adaptiveQuality()
  let quality = sample(0)
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene()
  const camera = config.height
    ? new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 140)
    : new T.PerspectiveCamera(40, 1, 0.08, 160)
  const finish = finishingPass(renderer)
  const reflections = new WeakMap()
  const key = new T.DirectionalLight(0xfff8f3)
  key.position.set(-5, 10, 4)
  const rim = new T.DirectionalLight(0xf1f5ff)
  rim.position.set(3, 5, -6)
  const ambient = new T.HemisphereLight(0xf9faff, 0xc4bebb)
  scene.add(key, rim, ambient)
  const extent = id === 'strategy' ? 13 : 8
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  Object.assign(key.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, far: 40 })
  key.shadow.camera.updateProjectionMatrix()
  key.shadow.bias = -0.00035
  key.shadow.normalBias = 0.018
  const mat = finishes()
  const view = await build(scene, camera, mat, canvas, renderer)
  let state, night
  function render() {
    if (!state || canvas.hidden) return
    view.draw(state, camera.aspect, night, quality)
    renderer.render(scene, camera)
    if (quality.finish) finish()
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = stage
    if (!w || !h) return
    const aspect = T.MathUtils.clamp(w / h, config.min, config.max)
    const height = Math.round(Math.min(h, w / aspect)),
      width = Math.round(Math.min(w, h * aspect))
    camera.aspect = aspect
    if (config.height) {
      const half = config.height / 2
      Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half })
      const bg = scene.background
      bg.repeat.x = (aspect * bg.image.height) / bg.image.width
      bg.offset.x = (1 - bg.repeat.x) * 0.5
    }
    camera.updateProjectionMatrix()
    const ratio = renderRatio(width, height, window.devicePixelRatio, quality)
    if (
      canvas.width !== Math.floor(width * ratio) ||
      canvas.height !== Math.floor(height * ratio) ||
      renderer.getPixelRatio() !== ratio
    ) {
      renderer.setDrawingBufferSize(width, height, ratio)
    }
    canvas.style.width = width + 'px'
    canvas.style.height = height + 'px'
    render()
  }
  function illuminate(dark, map) {
    night = dark
    map.colorSpace = T.SRGBColorSpace
    scene.background = map
    if (!reflections.has(map)) reflections.set(map, environment(map.image, dark))
    scene.environment = reflections.get(map)
    scene.environmentIntensity = dark ? 0.94 : 0.83
    key.intensity = dark ? 2.05 : 2.56
    rim.intensity = dark ? 5.9 : 3.6
    ambient.intensity = dark ? 0.21 : 0.53
    mat.theme(dark)
    resize()
  }
  illuminate(initial, first)
  async function refresh() {
    const dark = isDark()
    if (dark === night) return
    try {
      const map = await background(dark)
      if (isDark() === dark) illuminate(dark, map)
    } catch (error) {
      art.delete(dark)
      console.warn('Could not load scene artwork', error)
    }
  }
  new MutationObserver(refresh).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  })
  preference.addEventListener('change', refresh)
  new ResizeObserver(resize).observe(stage)
  await refresh()
  // Warm just the alternate backdrop of a mounted game. Wait for idle time
  // and defer HDR generation and GPU upload until the palette is selected.
  const connection = navigator.connection
  if (!connection?.saveData && !['slow-2g', '2g', '3g'].includes(connection?.effectiveType)) {
    const warm = () => {
      const other = !night
      if (document.hidden || canvas.hidden || art.has(other)) return
      background(other).catch(() => art.delete(other))
    }
    if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout: 2000 })
    else window.setTimeout(warm, 250)
  }
  canvas.addEventListener('webglcontextrestored', resize)
  return {
    draw(data, dt = 0) {
      state = data
      const next = sample(dt)
      if (next !== quality) {
        quality = next
        key.shadow.mapSize.set(quality.shadow, quality.shadow)
        key.shadow.map?.setSize(quality.shadow, quality.shadow)
        return resize()
      }
      render()
    },
    pick: view.pick,
  }
}
