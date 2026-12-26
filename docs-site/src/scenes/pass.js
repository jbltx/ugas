import { field, passReplay, waveSize } from './pass-replay.js'
import * as T from 'three'
import { asset, orient } from './assets.js'
import { convoyPose, deliveryPose, pulseTravel, scouts as scoutPositions } from './motion.js'
import {
  box,
  contact,
  drum,
  floor,
  glow,
  group,
  mesh,
  oval,
  metal,
  particles,
  ring,
  rod,
  sat,
  tau,
  weld,
} from './kit.js'

// Time is the sole clock for the outpost. Scrubbing never advances an internal simulation.
function gantry(site, m, side) {
  const column = group(site, side * 1.78, 0, -0.34)
  box(column, m.graphite, 0, 0.24, 0, 0.43, 0.48, 0.42, 0.052)
  box(column, m.panel, 0, 0.31, 0, 0.461, 0.192, 0.45, 0.04)
  box(column, m.lamp, 0, 0.32, 0.231, 0.234, 0.034, 0.013)
  const arm = group(column, 0, 0.586, 0)
  const forearm = group(arm, 0, 0.782, 0)
  for (const [joint, L] of [
    [arm, 0.782],
    [forearm, 0.693],
  ]) {
    drum(joint, m.graphite, 0, 0, 0, 0.143, 0.239, 18).rotateX(Math.PI / 2)
    drum(joint, m.steel, 0, 0, 0.125, 0.082, 0.031, 14).rotateX(Math.PI / 2)
    box(joint, m.panel, 0, L * 0.5, 0, 0.167, L - 0.11, 0.143, 0.027)
    rod(joint, m.chrome, [-side * 0.131, 0.094, 0], [-side * 0.121, L * 0.81, 0], 0.034)
    box(joint, m.graphite, 0, L * 0.5, 0.069, 0.081, 0.317, 0.023)
    weld(joint)
  }
  rod(forearm, m.graphite, [0, 0.61, 0], [0, 0.966, 0], 0.102, 0.034)
  const arc = glow(forearm, 0, 0.978, 0, 0.93, 0.82, 0xff933c)
  const ember = glow(forearm, 0, 0.978, 0, 0.31, 0.31, 0xffffff)
  const dust = particles(forearm, 47, 0xff9558, 3, 0.95)
  weld(column)
  return (time, progress) => {
    column.visible = progress > 0
    const active = progress < 1
    arm.rotation.z = side * (active ? 0.6 + 0.18 * Math.sin(time * 4) : -0.18)
    forearm.rotation.z = side * (active ? 1.57 + 0.26 * Math.cos(time * 5) : 2.92)
    arc.visible = ember.visible = active
    arc.material.opacity = 0.7 + 0.56 * Math.sin(time * 87)
    dust(active, (p, i) => {
      const u = (time * 2.25 + i * 0.136) % 1
      p.setXYZ(i, 0.44 * u * Math.cos(i * 43), 0.93 + u * Math.sin(i * 43) * 0.56, 0.74 * u)
    })
  }
}
function buildSite(scene, m, foundation) {
  const site = group(scene, -1.24, 0, 0.84)
  const pad = group(site),
    head = group(site, 0, 0.85)
  pad.add(orient(foundation, 0.16, 3.35, 'z'))
  contact(site, 0, 0.016, 0, 5.6, 5.4)
  // Layered rotary machinery and open support cage
  drum(head, m.panel, 0, 0.122, 0, 0.512, 0.24, 24)
  for (const side of [-1, 1]) {
    box(head, m.graphite, 0, 0.279, side * 0.39, 0.647, 0.527, 0.162, 0.08)
    drum(head, m.steel, 0, 0.46, side * 0.483, 0.219, 0.048, 18).rotateX(Math.PI / 2)
    ring(head, m.rubber, 0, 0.46, side * 0.519, 0.138, 0.031)
    oval(head, m.lamp, 0, 0.46, side * 0.529, 0.059)
  }
  const crown = group(head, 0, 0.495)
  const core = group(crown)
  for (const [x, w, r, mat] of [
    [-0.15, 1.15, 0.345, m.graphite],
    [0.479, 0.195, 0.313, m.steel],
    [1.16, 1.47, 0.159, m.graphite],
    [1.94, 0.562, 0.162, m.panel],
  ]) {
    drum(core, mat, x, 0, 0, r, w, 18).rotateZ(Math.PI / 2)
  }
  for (let i = 0; i < 12; i++) {
    const a = (tau * i) / 12
    rod(
      core,
      m.steel,
      [-0.745, 0.371 * Math.sin(a), 0.371 * Math.cos(a)],
      [0.502, 0.371 * Math.sin(a), 0.371 * Math.cos(a)],
      0.024,
    )
    if (i % 2 === 0)
      rod(
        core,
        m.panel,
        [0.381, 0.152 * Math.sin(a), 0.152 * Math.cos(a)],
        [2.257, 0.152 * Math.sin(a), 0.152 * Math.cos(a)],
        0.017,
      )
  }
  for (const x of [-0.731, -0.41, 0.18, 0.49, 0.787, 1.61, 2.25])
    ring(core, m.chrome, x, 0, 0, x > 0.56 ? 0.165 : 0.384, 0.021, 20).rotateY(Math.PI / 2)
  weld(head)
  weld(core)
  const arms = [-1, 1].map((side) => gantry(site, m, side))
  const welds = [-1, 1].map((s) => glow(site, s * 0.732, 1.04, 0.45, 1.07, 0.91, 0xff7833))
  const glints = [-1, 1].map((s) => glow(site, s * 0.73, 1.08, 0.49, 0.44, 0.36, 0xfff7d5, 1.26))
  const pulse = glow(crown, 2.231, 0, 0, 1.12, 0.78, 0xff7529)
  return (time, start, ready, finish, flash) => {
    const progress = sat((time - start) / (ready - start))
    site.visible = time >= start
    pad.scale.y = Math.max(0.012, sat(progress * 3))
    head.visible = progress > 0.26
    head.position.y = 0.843 * sat((progress - 0.26) * 2.6)
    crown.scale.setScalar(0.01 + 0.99 * sat((progress - 0.49) * 3.8))
    const turn =
      T.MathUtils.smoothstep(time, ready - 0.64, ready) *
      (1 - T.MathUtils.smoothstep(time, finish, finish + 0.73))
    head.rotation.y = T.MathUtils.lerp(
      0.52,
      Math.atan2(site.position.z - field.z, field.x - site.position.x),
      turn,
    )
    crown.rotation.z = T.MathUtils.lerp(0.118, -0.116, turn)
    core.rotation.x = progress < 1 ? time * 0.49 : 0
    core.position.x = -flash * 0.22
    pulse.material.opacity = flash * 1.6
    for (const light of [...welds, ...glints]) {
      light.visible = progress > 0.18 && progress < 1
      light.material.opacity = 0.98 + 0.36 * Math.sin(time * 48 + light.position.x)
    }
    for (const animate of arms) animate(time, progress)
  }
}
function outpost(scene, models) {
  const depot = orient(models.depot, 0.12, 2.61)
  const hq = orient(models.hq, 0.535, 5.69)
  const mine = orient(models.extractor, -0.418, 2.15)
  for (const [building, x, z, width] of [
    [hq, -5.966, -0.382, 7.8],
    [depot, -2.98, -3.73, 3.52],
    [mine, -8.48, -3.012, 3.15],
    [mine.clone(), -8.59, 2.77, 3.15],
  ]) {
    scene.add(building)
    building.position.set(x, 0, z)
    contact(scene, x, 0.012, z, width, width * 0.88)
  }
  const lights = [-1, 1].map((side) => glow(scene, -4.99 + side * 0.218, 0.56, 1.43, 0.88, 0.49, 0xffb566))
  const beacon = glow(scene, -5.966, 4.05, -0.382, 0.35, 0.37)
  return (time, dark) => {
    for (const lamp of lights) lamp.material.opacity = (dark ? 0.59 : 0.27) + 0.089 * Math.cos(time * 2)
    beacon.material.opacity = 0.5 + 0.49 * Math.sin(time * 4)
  }
}

// The ring has the same world-space centre and radius as the runtime query.
function pulseField(scene) {
  const zone = group(scene, field.x, 0.036, field.z)
  function layer(geometry, color) {
    const mat = new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, toneMapped: false })
    return mesh(zone, geometry, mat).rotateX(-Math.PI / 2)
  }
  const edge = layer(new T.RingGeometry(field.radius - 0.044, field.radius, 96), 0xff5120)
  const fill = layer(new T.CircleGeometry(field.radius, 96), 0xff5120)
  const wave = layer(new T.RingGeometry(field.radius - 0.13, field.radius, 96), 0xff9f58)
  const core = glow(zone, 0, 0.28, 0, 4.18, 1.93, 0xff6022)
  return (age, night) => {
    zone.visible = age >= -pulseTravel && age < 0.85
    if (!zone.visible) return
    const fade = 1 - sat((age - 0.2) / 0.65)
    edge.material.opacity = 0.87 * fade
    fill.material.opacity = (night ? 0.19 : 0.12) * fade
    wave.scale.setScalar(sat(age / 0.31))
    wave.material.opacity = age < 0 ? 0 : 0.94 * (1 - sat((age - 0.27) / 0.24))
    core.material.opacity = age < 0 ? 0 : 1.55 * (1 - sat(age / 0.5))
  }
}

// One short moving light per participant. All lifetimes use replay time.
function signal(scene, heavy = false) {
  const width = heavy ? 0.046 : 0.036
  const mat = new T.MeshBasicMaterial({
    color: 0xff5120,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  })
  const line = mesh(scene, new T.CylinderGeometry(width, width * 0.35, 1, 8), mat)
  const tip = glow(scene, 0, 0, 0, width * 17, width * 16, 0xff852b, 1.7)
  const glint = glow(scene, 0, 0, 0, width * 7, width * 6, 0xfff4db, 2.1)
  const up = new T.Vector3(0, 1, 0)
  const origin = new T.Vector3(),
    dir = new T.Vector3()
  return (age, from, to) => {
    const u = age / pulseTravel
    line.visible = tip.visible = glint.visible = u >= 0 && u < 1
    if (!line.visible) return
    origin.set(from.x, heavy ? 1.08 : 0.43, from.z)
    if (heavy) origin.lerp(dir.set(to.x, 1.08, to.z), 0.41)
    dir.set(to.x, heavy ? 0.11 : 0.38, to.z).sub(origin)
    const tail = Math.max(0, u - 0.48)
    tip.position.copy(origin).addScaledVector(dir, u)
    glint.position.copy(tip.position)
    line.position.copy(origin).addScaledVector(dir, (tail + u) / 2)
    line.scale.y = (u - tail) * dir.length()
    line.quaternion.setFromUnitVectors(up, dir.normalize())
  }
}

function convoy(scene, models) {
  // Authored forward axes differ. The convoy travels along local +X.
  const walker = orient(models.walker, Math.PI / 2, 1.606)
  const foe = orient(models.hauler, Math.PI / 2, 1.469)
  const friendly = orient(models.crawler, 0, 1.56)
  const enemies = Array.from({ length: waveSize }, (_, i) => {
    const root = group(scene)
    const body = group(root)
    body.add(i ? foe.clone() : walker)
    const struts = i ? [] : Array.from({ length: 4 }, (_, j) => walker.getObjectByName('Leg' + j))
    root.scale.setScalar(i % 3 === 1 ? 0.93 : 1)
    body.rotation.y = Math.PI + 0.78
    const shadow = contact(root, 0, 0.017, 0, 2.39, 1.77)
    const dust = particles(root, 103, 0xf6f6f6, 6, 0.43)
    const lamps = [-1, 1].map((s) => glow(body, 0.58, 0.361, s * 0.213, 0.41, 0.265, 0xff692f, 0.91))
    const shine = glow(root, -0.32, 0.043, 0.809, 0.189, 0.64, 0xff5723)
    shine.material.rotation = -0.12
    const tracks = [-1, 1].map((side) => {
      const track = contact(root, 0.834 + side * 0.221, 0.012, -0.77 + side * 0.236, 0.39, 4.69)
      track.rotateZ(-0.825)
      return track
    })
    const burn = glow(root, 0, 0.32, 0, 1.9, 1.36)
    return { root, body, shadow, dust, burn, struts, shine, lamps, tracks }
  })
  const scout = orient(models.scout, 0, 0.89)
  const scouts = scoutPositions.map(({ x, z }) => {
    const bot = group(scene)
    bot.add(scout.clone())
    bot.position.set(x, 0, z)
    contact(scene, bot.position.x, 0.012, bot.position.z, 1.8, 0.93)
    const lamp = glow(bot, 0.469, 0.248, 0, 0.622, 0.321, 0xffba6e)
    const pool = glow(scene, bot.position.x + 0.48, 0.074, bot.position.z + 0.49, 0.135, 0.686, 0xff9b56)
    return { bot, lamp, pool }
  })
  const unit = group(scene)
  unit.add(friendly)
  contact(unit, 0, 0.016, 0, 2.51, 1.56)
  const supply = glow(scene, -5.76, 1.22, 0.72, 0.44, 0.29)
  const fieldFx = pulseField(scene)
  const broadcast = signal(scene, true)
  const supports = [...scouts.map(({ bot }) => bot), unit].map((bot) => ({
    bot,
    animate: signal(scene),
    lamp: glow(bot, bot === unit ? 0.73 : 0.48, 0.38, 0, 1.23, 0.87, 0xff7027),
  }))
  return (time, ready, dark) => {
    const { pulses, support, cleared } = passReplay(ready)
    const pulse = pulses.findLast((p) => time >= p.start)
    const age = pulse ? time - pulse.at : -Infinity
    const flash = pulse ? 1 - sat((time - pulse.start) / pulseTravel) : 0
    fieldFx(age, dark)
    broadcast(pulse ? time - pulse.start : -1, { x: -1.24, z: 0.84 }, field)
    const entry = deliveryPose(time, ready.Train)
    unit.visible = time >= ready.Train
    unit.position.set(entry.x, 0, entry.z)
    unit.rotation.y = entry.yaw
    supply.material.opacity = 0.43 + 0.33 * Math.sin(time * 8)
    scouts.forEach(({ lamp, pool }) => {
      lamp.material.opacity = dark ? 1.06 : 0.49
      pool.visible = dark
    })
    const glints = Array(waveSize).fill(0)
    supports.forEach(({ bot, lamp, animate }, i) => {
      const event = support[i].findLast((e) => time >= e.start)
      const elapsed = event ? time - event.start : -1
      const marked = event?.marked ?? []
      const id = event && marked[i % marked.length]
      const point = event && time < cleared[id] ? convoyPose(time, id, ready.Build) : null
      if (bot !== unit) {
        bot.rotation.y = point
          ? Math.atan2(bot.position.z - point.z, point.x - bot.position.x)
          : 0.469 + 0.136 * Math.sin(i + time * 0.9)
      }
      lamp.material.opacity = point ? 1.92 * (1 - sat(elapsed / 0.23)) : 0
      animate(point ? elapsed : -1, bot.position, point)
      if (elapsed >= pulseTravel && elapsed < 0.54) {
        for (const index of marked) glints[index] = Math.max(glints[index], (0.54 - elapsed) * 3.6)
      }
    })
    enemies.forEach(({ root, body, shadow, dust, burn, struts, shine, lamps, tracks }, i) => {
      const death = time - cleared[i]
      root.visible = time >= 14 && death < 0.46
      const { x, z, walking } = convoyPose(Math.min(time, cleared[i]), i, ready.Build)
      root.position.set(x, 0, z)
      const bob = 0.016 * Math.sin(time * 13 + i)
      body.position.y = bob
      body.rotation.z = bob * 1.3
      for (const lamp of lamps) lamp.material.opacity = dark ? 1.04 : 0.62
      shine.visible = dark && death < 0
      shine.material.opacity = 0.78 + bob * 7
      for (const track of tracks) {
        track.visible = death < 0 && i > 0
        track.material.opacity = dark ? 0.72 : 0.243
      }
      struts.forEach((leg, j) => {
        leg.visible = death < 0
        const phase = time * 6 + (j === 0 || j === 3 ? 0 : Math.PI)
        leg.rotation.y = walking ? Math.sin(phase) * 0.165 : 0
        leg.position.y = 0.018 + (walking ? 0.069 * Math.max(0, Math.cos(phase)) : 0)
      })
      body.visible = shadow.visible = death < 0
      const pulseLight = age >= 0 && pulse.marked.includes(i) ? 1.34 * (1 - sat(age / 0.44)) : 0
      burn.material.opacity = death < 0 ? Math.max(pulseLight, glints[i]) : 2.4 * (1 - sat(death / 0.46))
      dust(root.visible && ((!dark && walking) || death >= 0), (p, k) => {
        const u = (k * 0.618034 + time * 1.12 + i * 0.32) % 1
        p.setXYZ(k, u * 1.4, 0.48 * u + 0.183 * Math.sin(k * 11.6), 0.34 * Math.cos(k * 9) - u * 0.9)
      })
    })
    return { finish: cleared.at(-1), flash }
  }
}

export async function build(scene, camera, m) {
  const names = ['hq', 'depot', 'extractor', 'pad', 'scout', 'crawler', 'hauler', 'walker']
  const models = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await asset(name, m)])),
  )
  camera.position.set(0, 30, 40)
  camera.lookAt(0, 0, 0)
  floor(scene, 0, 42)
  const construct = buildSite(scene, m, models.pad)
  const animate = convoy(scene, models)
  const illuminate = outpost(scene, models)
  const air = particles(scene, 610, 0xf6f8ff, 3, 0.74)
  const steam = particles(scene, 72, 0xdcdde1, 16, 0.086)
  const apron = metal(0x555457, 0.86, 0.35)
  apron.transparent = true
  apron.opacity = 0.43
  const plates = group(scene)
  for (let i = 0; i < 7; i++) {
    const plate = box(plates, apron, -3.46 - 0.194 * i, 0.008, 0.38 - 0.048 * i, 0.181, 0.016, 0.775)
    plate.rotation.y = -0.24
  }
  const pools = [-1, 1].map((s) => glow(scene, -1.24 + s * 0.868, 0.044, 2.68, 0.261, 1.17, 0xffac70))
  function draw({ time, start, ready }, aspect, dark) {
    const { finish, flash } = animate(time, ready, dark)
    plates.visible = time >= start.Build
    for (const pool of pools) {
      pool.visible = dark && time > start.Build + 4 && time < ready.Build
      pool.material.opacity = 0.46 + 0.25 * Math.cos(time * 32)
    }
    air(!dark, (p, i) => {
      const u = (time * 0.182 + i * 0.618034) % 1
      p.setXYZ(i, 11.6 * Math.sin(i * 75.14) - 2.3 * u, 7 * (1 - u), 10.5 * Math.sin(i * 20.77))
    })
    steam(true, (p, i) => {
      const u = (time * 0.46 + i * 0.618034) % 1
      p.setXYZ(
        i,
        -3.56 - u * 0.655 + u * 0.17 * Math.sin(i * 13),
        1.79 + u * 1.66,
        -3.73 + u * 0.298 * Math.cos(i),
      )
    })
    construct(time, start.Build, ready.Build, finish, flash)
    illuminate(time, dark)
  }
  return { draw }
}
