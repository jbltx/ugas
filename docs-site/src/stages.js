import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

// Three.js handles projection and animation only. The playtest can run without a canvas.
const orange = 0xff4318,
  steel = 0x384255,
  white = 0xfafaff,
  black = 0x121822,
  blue = 0x32e4ff
const cube = new T.BoxGeometry(),
  gem = new T.DodecahedronGeometry(1, 0)
const rounded = new RoundedBoxGeometry(1, 1, 1, 2, 0.14)
const barrel = new T.CylinderGeometry(1, 1, 1, 12)
const mats = new Map()
function paint(color) {
  if (!mats.has(color))
    mats.set(
      color,
      new T.MeshStandardMaterial({ color, flatShading: true, roughness: 0.48, metalness: 0.12 }),
    )
  return mats.get(color)
}
function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
function part(parent, geometry, color, x, y, z, w, h, d) {
  const mesh = new T.Mesh(geometry, paint(color))
  mesh.position.set(x, y, z)
  mesh.scale.set(w, h, d)
  parent.add(mesh)
  return mesh
}
const box = (p, ...args) => part(p, cube, ...args)
const smooth = (p, ...args) => part(p, rounded, ...args)
const stone = (p, ...args) => part(p, gem, ...args)
function shadow(parent, x, z, w, d) {
  const shade = new T.Mesh(
    new T.CircleGeometry(1, 24),
    new T.MeshBasicMaterial({ transparent: true, opacity: 0.24, color: 0x141024 }),
  )
  shade.rotation.x = -Math.PI / 2
  shade.scale.set(w, d, 1)
  shade.position.set(x, 0.016, z)
  parent.add(shade)
}
function environment(scene, sky, near, far) {
  scene.background = new T.Color(sky)
  scene.fog = new T.Fog(sky, near, far)
  scene.add(new T.HemisphereLight(0xe1f1ff, 0xffe0b9, 1.65))
  const sun = new T.DirectionalLight(0xffefa6, 2.5)
  sun.position.set(6, 9, 4)
  scene.add(sun)
}
function alpine(scene, camera) {
  environment(scene, 0xc4e2ff, 12, 41)
  for (let i = 0; i < 25; i++) {
    const y = 4 + ((i * 37) % 9)
    const x = ((i * 13) % 25) * 2 - 24,
      z = -10 - (i % 4) * 5
    part(scene, new T.ConeGeometry(1, 1, 7), 0x849abc, x, y / 2 - 3, z, 7, y, 6)
    part(scene, new T.ConeGeometry(1, 1, 7), white, x, y * 0.82 - 3, z, 2.6, y * 0.38, 2.2)
  }
  box(scene, steel, 0, -1, 0, 28, 1.8, 5)
  box(scene, white, 0, -0.06, 0, 28, 0.12, 5.2)
  for (let i = -12; i <= 12; i++) {
    box(scene, 0x8897ab, i, 0, 0, 0.012, 0.01, 5)
    box(scene, i % 4 ? black : orange, i, -0.35, 2.51, 0.8, 0.25, 0.05)
  }
  for (let x of [-8, 8]) {
    box(scene, steel, x, 1.7, -2, 0.08, 3.4, 0.08)
    box(scene, orange, x - 0.63, 3, -2, 1.26, 0.45, 0.05)
  }
  const actor = group(scene)
  shadow(actor, 0, 0, 1, 0.5)
  const body = group(actor, 0, 1.24, 0)
  body.rotation.z = -0.55
  smooth(body, black, 0, 0, 0, 0.57, 0.82, 0.52)
  smooth(body, white, 0.07, 0.23, 0, 0.68, 0.51, 0.58)
  smooth(body, white, 0.12, 0.77, 0, 0.62, 0.55, 0.55)
  smooth(body, black, 0.29, 0.77, 0, 0.33, 0.22, 0.58)
  box(body, orange, 0.38, 0.79, 0.298, 0.18, 0.045, 0.024)
  smooth(body, orange, 0, 0.51, 0, 0.7, 0.16, 0.66)
  const scarf = Array.from({ length: 16 }, (_, i) => box(actor, orange, 0, 0, 0, 0.22, 0.2 - i * 0.008, 0.15))
  const limbs = []
  for (const side of [-1, 1]) {
    for (const leg of [true, false]) {
      const pivot = group(body, 0, leg ? -0.3 : 0.3, side * (leg ? 0.18 : 0.39))
      const length = leg ? 0.57 : 0.4
      smooth(pivot, white, 0, -length / 2, 0, 0.25, length, 0.25)
      const end = group(pivot, 0, -length, 0)
      smooth(end, steel, 0, -length / 2, 0, 0.21, length, 0.21)
      smooth(end, leg ? black : orange, 0.07, -length, 0, 0.32, 0.18, 0.23)
      limbs.push({ pivot, end, side, leg })
    }
  }
  const drone = group(scene, 3, 1.5, 0)
  shadow(scene, 3, 0, 0.55, 0.4)
  stone(drone, steel, 0, 0, 0, 0.52, 0.52, 0.52)
  stone(drone, black, -0.24, 0, 0.23, 0.33, 0.34, 0.34)
  stone(drone, orange, -0.39, 0, 0.45, 0.15, 0.15, 0.15)
  const sparks = Array.from({ length: 22 }, (_, i) =>
    box(scene, i % 2 ? orange : 0xffbf41, 0, 0, 0, 0.09, 0.14, 0.08),
  )
  return ({ t, health }, aspect) => {
    camera.position.set(0, 3.1, Math.max(7, 15 / aspect))
    camera.lookAt(0, 1.6, 0)
    const f = Math.min(1, t / 1.15)
    actor.position.x = -5 + 10 * f
    actor.position.y = 0.12 + 0.26 * Math.sin(f * Math.PI)
    limbs.forEach(({ pivot, end, side, leg }) => {
      const stride = side * Math.sin(f * 17)
      pivot.rotation.z = leg ? 0.82 + stride * 1.08 : -0.12 - stride * 1.02
      end.rotation.z = leg ? -0.86 : 1.13
    })
    scarf.forEach((piece, i) => {
      const phase = i * 0.55 - t * 14
      piece.position.set(0.18 - i * 0.18, 1.72 + 0.12 * Math.sin(phase), 0)
      piece.rotation.z = -0.35 * Math.cos(phase)
    })
    const hit = Math.max(0, t - 0.92)
    drone.position.x = 3 + Math.min(hit * 5, 0.75)
    drone.rotation.z = hit * 4
    drone.scale.setScalar(health ? 1 : Math.max(0, 1 - hit * 6))
    sparks.forEach((s, i) => {
      s.visible = hit > 0 && hit < 0.48
      s.position.set(
        3 + hit * (i % 8) * Math.cos(i * 5),
        1.54 + Math.sin(i * 5) * hit * 6 - hit * hit * 4,
        hit * Math.cos(i) * 4,
      )
      s.rotation.z = i + hit * 9
    })
  }
}

function canyon(scene, camera) {
  environment(scene, 0x98dafa, 22, 86)
  box(scene, 0xcf8251, 0, -0.52, -30, 160, 1, 145)
  const segments = []
  for (let i = 0; i < 38; i++) {
    const g = group(scene)
    const asphalt = box(g, 0x474954, 0, -0.03, 0, 13, 0.06, 2.09)
    box(g, white, 0, 0.006, 0, 0.09, 0.01, 1.2)
    for (const side of [-1, 1]) {
      const d = 7 + ((i * 79) % 13)
      box(g, i % 2 ? orange : white, side * 6.45, 0.05, 0, 0.36, 0.1, 2)
      stone(
        g,
        i % 2 ? 0xad5434 : 0xdf8c54,
        side * (10 + d * 0.54),
        0,
        0,
        d * 0.56,
        1 + ((i * 17) % 13),
        d * 0.5,
      )
      if (i % 4 === 0) {
        box(g, black, side * 7, 0.8, 0, 0.1, 1.6, 0.1)
        box(g, 0xffc12c, side * 7, 1.5, 0, 1, 0.74, 0.14)
        box(g, black, side * 7, 1.5, 0.08, 0.66, 0.18, 0.05).rotation.z = 0.4
      }
    }
    segments.push({ g, asphalt })
  }
  const car = group(scene)
  shadow(car, 0, 0, 1.6, 2.6)
  smooth(car, white, 0, 0.74, 0, 2.46, 0.78, 4.3)
  smooth(car, black, 0, 1.23, 0.03, 2.05, 0.83, 2.59)
  smooth(car, white, 0, 1.65, 0, 1.96, 0.12, 2.08)
  box(car, orange, -0.44, 1.72, 0, 0.49, 0.03, 1.99)
  box(car, orange, -0.44, 0.78, 2.16, 0.49, 0.61, 0.02)
  box(car, black, 0, 0.42, 2.17, 2.32, 0.24, 0.17)
  box(car, black, 0, 1.55, 1.96, 2.45, 0.14, 0.37)
  const wheels = []
  for (const side of [-1, 1]) {
    box(car, steel, side * 0.84, 1.29, 1.94, 0.1, 0.56, 0.19)
    box(car, 0xff1705, side * 0.86, 0.9, 2.16, 0.6, 0.21, 0.09)
    box(car, orange, side * 1.234, 0.87, 0, 0.04, 0.31, 3.7)
    for (const z of [-1.36, 1.36]) {
      const w = group(car, side * 1.12, 0.5, z)
      part(w, barrel, black, 0, 0, 0, 0.51, 0.46, 0.51).rotation.z = Math.PI / 2
      part(w, barrel, steel, 0, 0, 0, 0.33, 0.48, 0.33).rotation.z = Math.PI / 2
      box(w, white, side * 0.25, 0, 0, 0.03, 0.1, 0.6)
      wheels.push(w)
    }
  }
  const dust = Array.from({ length: 28 }, () => stone(scene, 0xc59362, 0, 0, 0, 0.12, 0.12, 0.12))
  return ({ distance, lane, turn, mud }, aspect) => {
    for (const [i, { g, asphalt }] of segments.entries()) {
      const z = 8 - ((2 * i + 76 - (distance % 76)) % 76)
      g.position.set(3 * Math.sin((distance - z) * 0.047), 0, z)
      asphalt.material = paint(mud ? 0x75402a : 0x454957)
    }
    car.position.x = 3 * Math.sin(distance * 0.047) + lane
    car.rotation.y = -turn
    wheels.forEach((w) => (w.rotation.x = -distance * 2))
    dust.forEach((p, i) => {
      const phase = (distance * 0.23 + i * 0.27) % 1
      p.visible = mud
      p.position.set(
        car.position.x + (i % 2 ? 1 : -1) * (1 + phase),
        0.18 + phase * Math.sin(i * 53) * 1.3,
        1.64 + phase * 4,
      )
      p.scale.setScalar(0.13 * (1 - phase))
    })
    camera.position.set(car.position.x * 0.8, 3.3, aspect > 1.2 ? 9 : 11)
    camera.lookAt(car.position.x * 0.72, 1, -6)
  }
}

function orchard(scene, camera, canvas) {
  environment(scene, 0x104437, 30, 60)
  const root = group(scene)
  const star = new T.Shape()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.48 : 1,
      a = (i * Math.PI) / 5
    if (i === 0) star.moveTo(0, 1)
    else star.lineTo(Math.sin(a) * r, Math.cos(a) * r)
  }
  star.closePath()
  const shapes = [
    new T.OctahedronGeometry(1),
    rounded,
    new T.ExtrudeGeometry(star, { depth: 0.3, bevelSize: 0.06, bevelThickness: 0.1, bevelSegments: 2 }),
    new T.IcosahedronGeometry(1, 1),
    new T.CylinderGeometry(1, 1, 1, 6),
  ]
  const colors = [0xff2638, 0x15bfff, 0xffb600, 0x5dd31c, 0xc452ff]
  smooth(root, 0xd59833, 0, 0, -0.43, 6.6, 6.6, 0.42)
  smooth(root, 0x164447, 0, 0, -0.23, 6.38, 6.38, 0.32)
  for (let i = 0; i < 54; i++) {
    const g = stone(
      root,
      i % 2 ? 0x368841 : 0x23704e,
      (i % 2 ? 1 : -1) * (3.6 + (i % 7) * 0.33),
      Math.sin(i * 8) * 4,
      -0.4,
      0.52,
      0.38,
      0.42,
    )
    g.rotation.z = i
  }
  const tiles = []
  const pieces = Array.from({ length: 36 }, (_, i) => {
    const x = (i % 6) - 2.5,
      y = 2.5 - Math.floor(i / 6)
    tiles.push(smooth(root, 0x09282d, x, y, -0.03, 0.946, 0.946, 0.2))
    return stone(root, white, x, y, 0.36, 0.4, 0.4, 0.4)
  })
  const ray = new T.Raycaster()
  function draw({ cells, hits, selected, cursor }, aspect) {
    camera.position.set(0, 0, Math.max(9.45, 9.45 / aspect))
    camera.lookAt(0, 0, 0)
    pieces.forEach((m, i) => {
      const kind = cells[i],
        size = kind === 1 ? 0.7 : 0.415
      tiles[i].material = paint(
        hits.includes(i) ? 0xff720d : i === selected ? 0xffed73 : i === cursor ? 0x47d6da : 0x09282d,
      )
      m.material = paint(colors[kind])
      m.geometry = shapes[kind]
      m.scale.setScalar(size * (hits.includes(i) ? 1.08 : 1))
      m.rotation.set(kind === 4 ? Math.PI / 2 : 0.16, kind === 1 ? 0.04 : 0.2, 0)
      m.position.z = i === selected ? 0.46 : hits.includes(i) ? 0.44 : 0.27
    })
  }
  draw.pick = (x, y) => {
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera({ x: ((x - r.left) / r.width) * 2 - 1, y: 1 - ((y - r.top) / r.height) * 2 }, camera)
    const point = ray.ray.intersectPlane(new T.Plane(new T.Vector3(0, 0, 1), -0.28), new T.Vector3())
    if (!point || Math.abs(point.x) >= 3 || Math.abs(point.y) >= 3) return -1
    return Math.floor(point.x + 3) + 6 * Math.floor(3 - point.y)
  }
  return draw
}

function outpost(scene, camera) {
  environment(scene, 0x24354b, 36, 70)
  box(scene, 0x263546, 0, -0.22, 0, 65, 0.4, 50)
  box(scene, 0x485361, 0, -0.11, 0, 46, 0.2, 4)
  for (let i = 0; i < 105; i++) {
    const x = ((i * 37) % 41) - 20,
      z = (i % 2 ? -1 : 1) * (5 + Math.cos(i) * 1.3 + (i % 7))
    stone(scene, i % 2 ? 0x293241 : 0x475569, x, 0, z, 1 + (i % 5) * 0.38, 1 + Math.sin(i) * 0.6, 1.6)
  }
  for (let i = 0; i < 14; i++)
    stone(
      scene,
      blue,
      -8 + Math.sin(i * 8) * 2,
      0.6,
      -3 + Math.cos(i) * 1.2,
      0.45,
      0.7 + (i % 4) * 0.34,
      0.49,
    )
  const hq = group(scene, -7, 0, 0.5)
  for (let i = 0; i < 5; i++) {
    const s = 2.4 - i * 0.34
    part(hq, barrel, [black, white, steel, blue, white][i], 0, 0.28 + i * 0.54, 0, s, 0.56, s)
  }
  const turret = group(scene, -1.5, 0, -1)
  shadow(scene, -1.5, -1, 1.7, 1.4)
  part(turret, barrel, steel, 0, 0.55, 0, 1.31, 1.1, 1.31)
  smooth(turret, white, 0, 1.37, 0, 1.65, 0.74, 1.44)
  box(turret, blue, 1.32, 1.5, 0, 2.5, 0.26, 0.38)
  function tank(color) {
    const g = group(scene)
    shadow(g, 0, 0, 1, 0.73)
    for (const j of [-1, 1]) smooth(g, black, 0, 0.31, j * 0.49, 1.8, 0.61, 0.35)
    smooth(g, color, 0, 0.66, 0, 1.6, 0.48, 1.05)
    smooth(g, steel, 0.1, 1.05, 0, 0.87, 0.39, 0.81)
    box(g, color, 0.83, 1.13, 0, 1.45, 0.13, 0.15)
    return g
  }
  const unit = tank(blue)
  const enemies = Array.from({ length: 8 }, () => tank(orange))
  const laser = box(scene, 0xffdc6e, 1, 1.36, -1, 5, 0.09, 0.09)
  return ({ time, start, ready }, aspect) => {
    const factor = Math.max(1, 2.2 / aspect)
    camera.position.set(3 * factor, 13 * factor, 17 * factor)
    camera.lookAt(0, 0, 0)
    turret.visible = time >= start.Build
    turret.scale.y = Math.max(0.04, Math.min(1, (time - start.Build) / 20))
    unit.visible = time >= ready.Train
    unit.position.set(Math.min(0.5, -5 + time - ready.Train), 0, 2)
    const firstShot = Math.max(32, ready.Build, ready.Train)
    enemies.forEach((e, i) => {
      e.rotation.y = Math.PI
      e.position.set(4 + (i % 3) * 2.5 + Math.max(-3, (32 - time) * 0.39), 0, Math.floor(i / 3) * 2 - 2)
      e.visible = time >= 14 && time < firstShot + 1 + i
    })
    laser.visible = time >= firstShot && time < firstShot + 8
    laser.rotation.z = 0.04 * Math.sin(time * 7)
  }
}

const builders = { action: alpine, racing: canyon, puzzle: orchard, strategy: outpost }
export function mount(stage, id) {
  const canvas = stage.querySelector('canvas')
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.1, 120)
  const update = builders[id](scene, camera, canvas)
  let state
  const draw = (data) => {
    state = data
    if (!state || canvas.hidden) return
    update(state, camera.aspect)
    renderer.render(scene, camera)
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = stage
    if (!w || !h) return
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    draw(state)
  }
  new ResizeObserver(resize).observe(stage)
  resize()
  return { draw, pick: update.pick }
}
