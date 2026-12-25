import * as T from 'three'
import { studio, base, model } from './models.js'
import { pieces } from './pulse.js'

const tau = 2 * Math.PI,
  clamp = (n) => Math.min(1, Math.max(n, 0))
const frac = (n) => n - Math.floor(n)
const noise = (n) => frac(Math.sin(n * 17.467 + 4.97) * 57678)
function radial() {
  const data = new Uint8Array(128 * 128 * 4)
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const d = Math.hypot(x - 63.5, y - 63.5) / 64
      data.set([255, 255, 255, Math.round(255 * clamp(1 - d) ** 1.75)], 4 * (y * 128 + x))
    }
  const t = new T.DataTexture(data, 128, 128)
  t.magFilter = T.LinearFilter
  t.needsUpdate = true
  return t
}
const soft = radial()
function pool(parent, color, size) {
  const m = new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, map: soft })
  const plane = new T.Mesh(new T.PlaneGeometry(size, size), m)
  plane.rotation.x = -Math.PI / 2
  parent.add(plane)
  return plane
}
function hoop(parent, color, width, opacity = 1) {
  const m = new T.MeshBasicMaterial({
    color,
    opacity,
    side: T.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
  const mesh = new T.Mesh(new T.RingGeometry(1 - width, 1, 100), m)
  mesh.rotation.x = -Math.PI / 2
  parent.add(mesh)
  return mesh
}
function beam(parent, color, width) {
  const mesh = new T.Mesh(
    new T.CylinderGeometry(width, width, 1, 18, 1, true),
    new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: T.AdditiveBlending }),
  )
  parent.add(mesh)
  return mesh
}
function dust(parent) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 140)
  mesh.frustumCulled = false
  const dummy = new T.Object3D()
  for (let i = 0; i < mesh.count; i++) mesh.setColorAt(i, new T.Color(i % 3 === 1 ? 0xff2512 : 0xfff2e6))
  parent.add(mesh)
  return (t, radius) => {
    mesh.visible = t >= 0 && t < 1.4
    if (!mesh.visible) return
    for (let i = 0; i < mesh.count; i++) {
      const a = i * 7.853 + noise(i) * 2,
        speed = 2.6 + noise(i + 517) * 8
      const s = t * speed,
        c = Math.max(0, 1 - t * (0.78 + noise(i + 105)))
      const x = Math.cos(a),
        z = Math.sin(a)
      dummy.position.set(x * s, 0.06 + t * (2 + noise(i + 101) * 6) - t * t * 8, z * s)
      dummy.scale.set((0.08 + noise(i + 312) * 0.21) * c, 0.025 * c, 0.029 * c)
      if (s > radius + 2.3 || dummy.position.y < 0) dummy.scale.setScalar(0)
      dummy.rotation.set(0, -a, 0.42 - t * 1.45)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
}
function unit(item) {
  const g = new T.Group()
  const body = model(item)
  const shadow = pool(g, 0x000000, 1.58)
  shadow.position.y = 0.021
  const halo = hoop(g, 0xff2210, 0.083)
  halo.position.y = 0.034
  halo.scale.setScalar(item.kind === 'Freight' ? 0.68 : 0.467)
  const light = pool(g, 0xff1609, 1.65)
  light.position.y = 0.028
  const trail = beam(g, 0xff5438, 0.41)
  const travel = beam(g, 0xffebe3, 0.038)
  // The miniature moves separately from its projected contact shadow.
  g.add(body)
  body.children.forEach((mesh) => {
    mesh.userData.tile = [item.anchor[0], item.anchor[2]]
  })
  const [x, , z] = item.anchor
  g.position.set(x, 0, z)
  const space = item.kind === 'Orbit',
    cargo = item.kind === 'Freight'
  return {
    group: g,
    body,
    draw(origin, marked, age, time) {
      const dx = x - origin[0],
        dz = z - origin[1],
        distance = Math.hypot(dx, dz)
      const t = marked && age !== null ? Math.max(0, age - distance * 0.108) : 0
      const lift = space ? 0.48 + 0.05 * Math.sin(time * 2 + x) : 0
      body.position.set(0, lift, 0)
      body.rotation.set(0, space ? -0.29 : 0, 0)
      body.scale.setScalar(1)
      body.visible = t < 1.42
      halo.visible = marked
      light.visible = marked && t < 0.23
      halo.material.opacity = t > 0.23 ? 0.38 : 0.8 + 0.18 * Math.sin(time * 4 + x)
      light.material.opacity = 0.7
      shadow.material.opacity = (space ? 0.62 : 1) * clamp(1 - t * 3.5)
      trail.visible = travel.visible = false
      if (t <= 0 || !body.visible) return
      if (cargo) {
        const y = 11 * t * t
        body.position.y = y
        body.rotation.y = t * 0.5
        trail.visible = travel.visible = true
        trail.position.y = travel.position.y = 5 + y
        trail.scale.y = travel.scale.y = 10
        trail.material.opacity = clamp(0.6 - t * 0.88)
        travel.material.opacity = clamp(1 - t)
      } else if (space) {
        const s = t * t * t * 32
        body.position.add(new T.Vector3(0.31 * s, t * 0.65, -s))
        body.rotation.x = 0.2 * t
        body.rotation.z = t * 1.25
        body.scale.z = 1 + 5 * t * t
        travel.visible = trail.visible = true
        for (const part of [travel, trail]) {
          const end = body.position.clone().add(new T.Vector3(0, -lift, 0))
          part.position.copy(end).multiplyScalar(0.5)
          part.position.y += lift
          part.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), end.clone().normalize())
          part.scale.set(0.49, end.length, 0.49)
          part.material.opacity = clamp(1 - t * 1.34) * (part === travel ? 1 : 0.39)
        }
      } else {
        const direction = distance ? Math.atan2(dz, dx) : 1.14
        const range = t * (6.6 + distance * 0.95)
        // Ballistic arc with gravity, radial impulse and spin around the tangent.
        body.position.set(
          range * Math.cos(direction),
          t * (7.2 - distance * 0.47) - 8.4 * t * t,
          range * Math.sin(direction),
        )
        body.rotation.set(Math.sin(direction) * t * 7.45, t * 3, -Math.cos(direction) * t * 7.45)
      }
    },
  }
}
export function createArena(canvas, context) {
  const renderer = new T.WebGLRenderer({
    canvas,
    context,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.setClearColor(0x000000, 0)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const scene = new T.Scene()
  scene.environment = studio()
  scene.environmentIntensity = 0.45
  const camera = new T.OrthographicCamera(-5.5, 5.5, 3.5, -3.5, 0.1, 68)
  const target = new T.Vector3(0, 0.13, 0)
  const key = new T.DirectionalLight(0xfffbf3, 2.4)
  key.position.set(-6, 7, -3)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 0.5, far: 23 })
  key.shadow.normalBias = 0.018
  key.shadow.bias = -0.00018
  const rim = new T.DirectionalLight(0xe6ecff, 1.15)
  rim.position.set(6, 3, 4)
  const flare = new T.PointLight(0xff2008, 6, 7, 2)
  const emitter = new T.Group()
  scene.add(key, rim, new T.HemisphereLight(0xdde9ff, 0x644d45, 0.24), emitter)
  emitter.add(flare)
  const aim = hoop(emitter, 0xff1204, 0.012)
  const echo = hoop(emitter, 0xff5435, 0.005)
  const tint = hoop(emitter, 0xff1204, 1, 0.089)
  const wave = hoop(emitter, 0xffded4, 0.037)
  const wake = hoop(emitter, 0xff2011, 0.12)
  const light = pool(emitter, 0xff2f0a, 2.3)
  const cursor = hoop(emitter, 0xffffff, 0.073)
  cursor.scale.setScalar(0.254)
  const spark = new T.Mesh(new T.OctahedronGeometry(0.15), new T.MeshBasicMaterial({ color: 0xfff6e7 }))
  const wire = new T.Mesh(
    new T.OctahedronGeometry(0.233),
    new T.MeshBasicMaterial({ wireframe: true, color: 0xff2920 }),
  )
  emitter.add(spark, wire)
  const ray = beam(emitter, 0xff2410, 0.19),
    core = beam(emitter, 0xffeecc, 0.052)
  ray.position.y = core.position.y = 4
  ray.scale.y = core.scale.y = 8
  const burst = dust(emitter)
  const cast = new T.Raycaster()
  const floor = new T.Plane(new T.Vector3(0, 1, 0), 0)
  const layouts = new Map()
  let actors = [],
    platform,
    world,
    aspect
  function setGame(game) {
    if (world === game) return
    if (platform) scene.remove(platform)
    for (const actor of actors) scene.remove(actor.group)
    world = game
    platform = base(game.name)
    if (!layouts.has(game))
      layouts.set(
        game,
        pieces(game).map((p) => ({ id: p.id, ...unit(p) })),
      )
    actors = layouts.get(game)
    scene.add(platform, ...actors.map((a) => a.group))
  }
  function resize(w, h) {
    renderer.setSize(w, h, false)
    aspect = w / h
  }
  function draw({ game, origin, rule, hits, age = null, time = 0, yaw = 0 }) {
    setGame(game)
    const blast = age === null ? 0 : Math.pow(clamp(1 - age * 1.52), 2)
    const zoom = game.name === 'Orbit' ? 9.95 : game.name === 'Freight' ? 11.94 : 11.3
    const width = Math.max(zoom, aspect * 7.42)
    const half = (width / 2) * (1 + blast * 0.036)
    Object.assign(camera, { left: -half, right: half, top: half / aspect, bottom: -half / aspect })
    camera.updateProjectionMatrix()
    const angle = 0.45 + yaw
    camera.position.set(13 * Math.sin(angle), 9.75, 13 * Math.cos(angle))
    camera.lookAt(target)
    camera.position.x += blast * 0.115 * Math.sin(time * 80)
    camera.position.y += blast * 0.12 * Math.cos(time * 60)
    emitter.position.set(origin[0], 0.052, origin[1])
    const r = rule.radius
    const after = age !== null
    aim.scale.setScalar(r)
    echo.scale.setScalar(r + 0.065 + 0.024 * Math.sin(time * 3))
    echo.material.opacity = after ? 0.2 : 0.7
    aim.material.opacity = after ? 0.52 : 1
    tint.scale.setScalar(r)
    tint.material.opacity = after ? 0.035 : 0.102
    light.material.opacity = 0.82 + 0.13 * Math.sin(time * 3)
    spark.visible = wire.visible = cursor.visible = !after
    spark.position.y = wire.position.y = 0.412 + 0.05 * Math.sin(time * 3)
    spark.rotation.y = wire.rotation.y = time * 1.72
    const expansion = after ? age / 0.108 : 0
    wave.visible = wake.visible = after && expansion < r + 1.7
    if (wave.visible) {
      wave.scale.setScalar(expansion + 0.04)
      wake.scale.setScalar(expansion + 0.03)
      wave.material.opacity = clamp(r + 1.7 - expansion)
      wake.material.opacity = wave.material.opacity * 0.73
    }
    flare.position.y = 1.34
    flare.intensity = after ? 1.2 + 90 * blast : 4 + 0.77 * Math.sin(time * 4)
    ray.material.opacity = blast * 0.44
    core.material.opacity = blast * 0.95
    burst(after ? age : -1, r)
    actors.forEach((a) => a.draw(origin, hits.includes(a.id), age, time))
    renderer.render(scene, camera)
  }
  function pick(x, y) {
    cast.setFromCamera(new T.Vector2(x * 2 - 1, 1 - y * 2), camera)
    // Aim at a model's footprint even when the pointer lands on its crown.
    const resting = actors.filter((a) => a.body.visible && a.body.position.y < 0.8 && a.body.position.x === 0)
    const [hit] = cast.intersectObjects(
      resting.map((a) => a.body),
      true,
    )
    if (hit) return hit.object.userData.tile
    const point = cast.ray.intersectPlane(floor, new T.Vector3())
    return point && Math.abs(point.x) < 3.56 && Math.abs(point.z) < 3.56
      ? [Math.round(point.x), Math.round(point.z)]
      : null
  }
  return { resize, draw, pick }
}
