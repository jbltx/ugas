import * as T from 'three'
import { studio } from '../models.js'
import { loadArt, palette } from './materials.js'
import { sanctum } from './island.js'

export async function createSanctum(canvas, progress) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  renderer.toneMapping = T.ACESFilmicToneMapping
  const art = await loadArt(progress)
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(33, 1, 0.1, 120)
  scene.environment = studio()
  scene.fog = new T.FogExp2()
  const sky = new T.HemisphereLight(),
    sun = new T.DirectionalLight(),
    rim = new T.DirectionalLight()
  sun.position.set(-7, 12, 4)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(innerWidth <= 640 ? 1024 : 2048)
  Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.5, far: 42 })
  sun.shadow.normalBias = 0.023
  sun.shadow.bias = -0.00032
  rim.position.set(1, 4, -6)
  const fill = new T.PointLight(0xff6427, 8, 6)
  fill.position.set(-1.72, 2.5, 1.54)
  const portal = new T.PointLight(0x40b9ff, 18, 7)
  portal.position.set(0, 2.73, -5.93)
  scene.add(sky, sun, rim, fill, portal)
  const paint = palette(art),
    island = sanctum(scene, art)
  let night = false
  function background() {
    const texture = scene.background
    texture.center.set(0.5, 0.5)
    const ratio = camera.aspect / (texture.image.width / texture.image.height)
    texture.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio))
  }
  function light(value) {
    night = value === 'night'
    scene.background = art[value]
    background()
    sun.color.setHex(night ? 0xe8d8ff : 0xffebd3)
    sun.intensity = night ? 1.43 : 3.05
    rim.color.setHex(night ? 0xa186ff : 0xb4e6ff)
    rim.intensity = night ? 3.85 : 1.67
    sky.color.setHex(night ? 0xb2afff : 0xc6ddff)
    sky.groundColor.setHex(night ? 0x5c385e : 0x776685)
    sky.intensity = night ? 0.48 : 1.04
    portal.color.setHex(night ? 0xac60ff : 0x34bfff)
    fill.intensity = night ? 8 : 2.5
    scene.environmentIntensity = 0.52
    scene.fog.color.setHex(night ? 0x292345 : 0x96bedc)
    renderer.toneMappingExposure = night ? 1.13 : 1.01
    island.theme(night)
    paint(night)
  }
  return { renderer, scene, camera, art, island, background, light, portal }
}
