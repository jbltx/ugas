import * as T from 'three'
import { adaptiveQuality, renderRatio } from '../scenes/quality.js'
import { createSanctum } from '../sanctum/world.js'
import { actor } from '../sanctum/cast.js'
import { group, glow, mesh, model, seal, tau } from '../sanctum/materials.js'
import { weather, spells } from '../sanctum/magic.js'
import { hp } from './session.js'
import { labels } from './chapters.js'

export const yaw = 0.68
function ground(x, z) {
  const r = Math.hypot(x, z)
  return 0.025 + 0.17 * (1 - T.MathUtils.smoothstep(r, 2.85, 3.3))
}
function ring(parent, inner, outer, color, opacity = 1) {
  const o = mesh(
    parent,
    new T.RingGeometry(inner, outer, 80),
    new T.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      depthWrite: false,
      side: T.DoubleSide,
      toneMapped: false,
    }),
  )
  o.rotation.x = -Math.PI / 2
  return o
}

export async function stage(canvas, layer, progress, select) {
  const { scene, art, renderer, camera, portal, light, background, island } = await createSanctum(
    canvas,
    progress,
  )
  const air = weather(scene)
  const heroFx = group(scene)
  const sparkle = spells(heroFx, art)
  const bodies = {},
    objects = {},
    buttons = {},
    floaters = new Map()
  const actors = ['hero', 'guardian', 'oracle', 'sentinel']
  function label(id) {
    const el = document.createElement('button')
    el.className = 'target'
    el.innerHTML = '<span>' + labels[id] + '</span><i></i>'
    el.onclick = () => select(id)
    layer.append(el)
    buttons[id] = el
  }
  for (const [i, id] of actors.entries()) {
    const b = actor(scene, art, i ? id + '-rig' : 'pilgrim', [1.9, 2.02, 1.94, 2.54][i], i)
    const holder = group(scene)
    b.base = holder
    b.highlight = ring(holder, 0.52, 0.57, i ? 0xff5120 : 0xffce77)
    b.light = glow(holder, 0xff6a2a, 1.75, 0, 0, 1, 0.27)
    b.warning = group(scene)
    b.area = ring(b.warning, 0, 1, 0xda331d, 0.21)
    ring(b.warning, 0.97, 1, 0xff563b, 0.84)
    b.gauge = ring(b.warning, 0.925, 1, 0xffdb9e, 0.9)
    b.rune = seal(b.warning, art.glyph, 1.85, 0xff6b32, 0, 0.008, 0)
    b.rune.material.opacity = 0.43
    b.body = b.root.getObjectByProperty('isSkinnedMesh', true)
    bodies[id] = b
    if (i) label(id)
  }
  for (const [id, h] of [
    ['coffer', 1.03],
    ['beacon', 2.35],
    ['quartz', 1.59],
  ]) {
    const root = group(scene)
    const obj = model(art, id, root, h, 0, 0, 0, 0.5)
    objects[id] = { root, obj, h, light: glow(root, 0x64fff5, 2, 0.43, 0, h * 0.81, 0.24) }
    label(id)
  }
  label('marker')
  // The shrine and crystal remain at the edges of the sanctuary after discovery.
  const crystal = model(art, 'quartz', scene, 1.65, -4.5, 0, -2.4, 0.28)
  const shrine = model(art, 'beacon', scene, 2.42, 4.5, 0, -2.45, 0.35)
  const tracer = Array.from({ length: 10 }, (_, i) => glow(scene, 0xc68aff, 0.58 - 0.044 * i, 0.85))
  const trail = Array.from({ length: 11 }, (_, i) => glow(scene, 0x8ee9ff, 1.14 - 0.07 * i, 0.63))
  const slash = mesh(
    scene,
    new T.RingGeometry(1.24, 1.38, 50, 1, 0, 2.48),
    new T.MeshBasicMaterial({
      transparent: true,
      color: 0xffca81,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
  )
  const reach = ring(scene, 0.985, 1, 0xff9d42)
  const marker = group(scene)
  ring(marker, 0.62, 0.68, 0xff6921)
  const guide = seal(marker, art.glyph, 1.34, 0xff8f18, 0, 0.03, 0)
  const beacon = glow(marker, 0xff7428, 1.5, 0.74, 0, 0.28, 0)
  const pathPoint = ring(scene, 0.19, 0.245, 0xff5725)
  const crosshair = new T.Raycaster()
  const plane = new T.Plane(new T.Vector3(0, 1, 0), -0.14)
  const focus = new T.Vector3(0, 2.6, 0),
    aim = new T.Vector3(),
    point = new T.Vector3()
  let zoom = 1,
    dist = 0,
    night = false,
    w = 1,
    h = 1,
    elapsed = 0
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const sample = adaptiveQuality()
  let quality = sample(0)
  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    renderer.setDrawingBufferSize(w, h, renderRatio(w, h, Math.min(devicePixelRatio, 1.6), quality))
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    background()
  }
  function theme(dark) {
    night = dark
    light(dark ? 'night' : 'frost')
  }
  theme(false)
  resize()
  new ResizeObserver(resize).observe(canvas)
  const toScreen = (el, obj, y, dx = 0) => {
    point.set(obj.x, y, obj.z).project(camera)
    const x = (point.x * 0.5 + 0.5) * w + dx,
      top = (0.5 - point.y * 0.5) * h
    el.style.left = Math.round(T.MathUtils.clamp(x, 45, w - 45)) + 'px'
    el.style.top = Math.round(Math.max(22, top)) + 'px'
  }
  function pick(e) {
    const rect = canvas.getBoundingClientRect()
    crosshair.setFromCamera(
      { x: (2 * (e.clientX - rect.left)) / w - 1, y: 1 - (2 * (e.clientY - rect.top)) / h },
      camera,
    )
    const pickables = [
      ...Object.entries(bodies).filter(([id, b]) => id !== 'hero' && b.root.visible && !buttons[id].hidden),
      ...Object.entries(objects).filter(([, b]) => b.root.visible),
    ]
    for (const [id, b] of pickables) {
      if (crosshair.intersectObject(b.body ?? b.obj, true).length) return select(id)
    }
    if (crosshair.ray.intersectPlane(plane, point)) select('floor', [point.x, point.z])
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button === 0) pick(e)
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      zoom = T.MathUtils.clamp(zoom * Math.exp(e.deltaY * 0.0007), 0.7, 1.32)
    },
    { passive: false },
  )
  function showActor(g, a) {
    const b = bodies[a.id],
      isHero = a === g.hero
    const age = g.time - (a.since ?? 0)
    if (a.dead && age > 1.7 && !isHero) return
    const act = g.time < a.until || a.dead ? a.action : null
    const cast = act === 'cast',
      heal = act === 'heal',
      strike = ['attack', 'flame', 'spin'].includes(act)
    const clip = a.dead ? 'fall' : heal ? 'heal' : cast ? 'cast' : strike ? 'strike' : a.move ? 'run' : 'idle'
    const span = a.until - a.since
    const phase = a.dead ? Math.min(0.83, age / 1.58) : act ? age / span : 0
    const sample = clip === 'idle' || clip === 'run' ? g.time : phase * 3.967
    const groundY = ground(a.x, a.z)
    b.root.visible = true
    b.base.visible = !a.dead
    b.root.position.set(a.x, groundY, a.z)
    b.root.rotation.y = a.yaw + (act === 'spin' ? tau * phase : 0)
    const blink = Math.max(0, 1 - (g.time - a.hit) / 0.24)
    b.root.rotation.z = blink * 0.11
    b.root.scale.setScalar(0.08 + 0.92 * T.MathUtils.smoothstep(g.time - a.spawn, 0, 0.29))
    b.pose(clip, sample, isHero && g.equipped && !cast && !heal && !a.dead)
    b.body.material.emissive.setRGB(blink * 0.8, blink * 0.1, blink * 0.035)
    b.base.position.set(a.x, groundY + 0.018, a.z)
    b.highlight.visible = isHero || g.target === a
    b.light.material.opacity =
      Math.max(0, 1 - (g.time - a.spawn) / 0.62) + blink * 0.56 + (act === 'dash' ? 0.84 : 0)
    if (isHero) {
      trail.forEach((spark, i) => {
        spark.visible = act === 'dash'
        if (!spark.visible) return
        const d = Math.min(age * 10, i * 0.19)
        spark.position.set(
          a.x - Math.sin(a.yaw) * d,
          groundY + 0.77 + 0.15 * Math.sin(i * 1.77),
          a.z - Math.cos(a.yaw) * d,
        )
        spark.material.opacity = (1 - phase) * 0.85
      })
      slash.visible = act === 'attack' && phase > 0.21 && phase < 0.66
      if (slash.visible) {
        const f = (phase - 0.21) / 0.45
        slash.position.set(a.x, groundY + 1.27 - 0.36 * f, a.z)
        slash.rotation.set(Math.PI / 2, a.yaw + f * 2.55 - 1.58, 0.16, 'YXZ')
        slash.material.opacity = Math.sin(Math.PI * f) * 0.97
      }
      reach.visible = act === 'spin'
      if (reach.visible) {
        reach.position.set(a.x, 0.226, a.z)
        reach.scale.setScalar(3.6 * Math.min(1, phase * 2))
        reach.material.opacity = Math.sin(phase * Math.PI)
      }
      heroFx.position.set(a.x, groundY - 0.2, a.z)
      heroFx.rotation.y = a.yaw
      sparkle(
        heal ? 'heal' : act === 'spin' || act === 'flame' ? 'strike' : cast ? 'cast' : null,
        sample,
        phase,
        night,
      )
    } else if (!a.dead) {
      const btn = buttons[a.id]
      btn.hidden = false
      btn.classList.toggle('chosen', a === g.target)
      btn.lastChild.style.width = (hp(a) / a.gc.currentValue('MaxHealth')) * 100 + '%'
      btn.firstChild.textContent = labels[a.id] + ' · ' + Math.ceil(hp(a))
      toScreen(btn, a, groundY + b.height + 0.29)
      if (a.warning) {
        const { radius, delay, ends } = a.warning
        const center = cast ? g.hero : a
        b.warning.visible = true
        b.warning.position.set(center.x, 0.242, center.z)
        b.warning.scale.setScalar(cast ? 0.79 : radius)
        b.gauge.scale.setScalar(Math.max(0.01, 1 - (ends - g.time) / delay))
        b.area.material.opacity = 0.13 + 0.09 * Math.sin(g.time * 16)
        b.rune.rotation.z = elapsed * 0.53
        b.light.material.opacity = 0.64
      }
    }
  }
  function draw(g, dt) {
    const next = sample(dt)
    if (next !== quality) {
      quality = next
      resize()
    }
    elapsed += dt
    const p = g.hero
    const k = dist === 0 || still ? 1 : 1 - Math.exp(-dt * 5)
    const narrow = w / h < 0.92
    if (!p) aim.set(0, 2.23, 0)
    else {
      aim.set(p.x * 0.53, 1, p.z * 0.53)
      if (g.target) {
        aim.x += g.target.x * 0.22
        aim.z += g.target.z * 0.22
      }
    }
    focus.lerp(aim, k)
    const fit = p ? Math.max(1, (1.03 * h) / w) : Math.max(1, (1.13 * h) / w)
    const radius = p ? (g.enemies.length ? 18.9 : 18.1) : 27.3
    dist += (radius * Math.pow(fit, 0.76) * zoom - dist) * k
    const elevation = p ? 0.83 : narrow ? 0.78 : 0.67
    camera.position.setFromSphericalCoords(dist, Math.PI * 0.5 - elevation, yaw).add(focus)
    camera.lookAt(focus)
    camera.updateMatrixWorld()
    scene.fog.density = 0.33 / (dist + 3)
    const live = g.started || g.n > 1
    island.update(still ? 0 : elapsed, live, Boolean(p))
    portal.intensity = live ? 18 : 0
    air(still ? 0 : elapsed, night, renderer.getPixelRatio())
    for (const btn of Object.values(buttons)) btn.hidden = true
    for (const b of Object.values(bodies)) b.root.visible = b.base.visible = b.warning.visible = false
    for (const o of Object.values(objects)) o.root.visible = false
    heroFx.visible = !!p
    if (p) showActor(g, p)
    else {
      slash.visible = reach.visible = false
      for (const spark of trail) spark.visible = false
    }
    for (const a of g.enemies) showActor(g, a)
    crystal.visible = g.n > 5
    shrine.visible = g.n > 6
    const oracle = g.alive.find((a) => a.id === 'oracle' && a.warning)
    tracer.forEach((sprite, i) => {
      sprite.visible = !!oracle
      if (!oracle) return
      const u = T.MathUtils.clamp(1 - (oracle.warning.ends - g.time) / 0.55 - i * 0.037, 0, 1)
      sprite.position.set(
        oracle.x + (p.x - oracle.x) * u,
        1.38 + 0.54 * Math.sin(Math.PI * u),
        oracle.z + (p.z - oracle.z) * u,
      )
    })
    const item = g.marker ?? g.prop
    marker.visible = !!item && !g.complete
    if (item) {
      const { x, z, id } = item
      const y = ground(x, z)
      marker.position.set(x, y + 0.04, z)
      guide.rotation.z = elapsed * 0.9
      beacon.material.opacity = 0.63 + 0.2 * Math.sin(elapsed * 4)
      if (g.prop) {
        const o = objects[id]
        o.root.visible = true
        o.root.position.set(x, y, z)
        o.root.scale.setScalar(0.06 + 0.94 * T.MathUtils.smoothstep(g.time - g.prop.spawn, 0, 0.32))
        o.light.material.opacity = g.complete ? 0.9 : 0.32
      }
      if (!g.complete) {
        buttons[id].hidden = false
        toScreen(buttons[id], item, y + (objects[id]?.h ?? 0.5) + 0.37)
      }
    }
    pathPoint.visible = !!g.destination && !g.destination.victim
    if (pathPoint.visible) pathPoint.position.set(g.destination.x, 0.232, g.destination.z)
    for (const [c, el] of floaters)
      if (!g.changes.includes(c)) {
        el.remove()
        floaters.delete(c)
      }
    for (const c of g.changes) {
      if (!floaters.has(c)) {
        const el = document.createElement('strong')
        el.className = 'number ' + c.kind
        el.textContent = c.text
        layer.append(el)
        floaters.set(c, el)
      }
      const float = floaters.get(c),
        age = g.time - c.at
      toScreen(float, c, 1.83 + age * 1.4)
      float.style.opacity = Math.min(1, (1.2 - age) * 1.8)
    }
    renderer.render(scene, camera)
  }
  return {
    draw,
    theme,
    reset: () => {
      zoom = 1
    },
  }
}
