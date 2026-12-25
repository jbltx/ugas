import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { chapters, lane, span } from './simulation.js'

const pi = Math.PI,
  white = 0xfff7e8,
  red = 0xff2617,
  iron = 0x35363a,
  black = 0x111216
const vector = (...p) => new T.Vector3(...p)
function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geometry, material)
  obj.position.set(x, y, z)
  parent.add(obj)
  return obj
}
function texture(w, h, paint) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  paint(canvas.getContext('2d'), w, h)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}
function glowMap() {
  return texture(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
    for (const [at, a] of [
      [0, 1],
      [0.08, 0.72],
      [0.25, 0.27],
      [0.6, 0.07],
      [1, 0],
    ])
      g.addColorStop(at, `rgba(255,255,255,${a})`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 128, 128)
  })
}
function pool(parent, map, color, w, h, x, y, z, opacity = 1) {
  const lamp = mesh(
    parent,
    new T.PlaneGeometry(w, h),
    new T.MeshBasicMaterial({
      color,
      map,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      opacity,
    }),
    x,
    y,
    z,
  )
  lamp.rotation.x = -pi / 2
  return lamp
}

// Batch the architecture, cables and thousands of lit windows into three draw calls.
function city(scene, glow) {
  let state = 879
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647
  const solid = [],
    lit = [],
    halos = []
  const block = (x, y, z, w, h, d, color = iron, light = false, rot = null) => {
    const matrix = new T.Matrix4().compose(vector(x, y, z), rot || new T.Quaternion(), vector(w, h, d))
    ;(light ? lit : solid).push({ matrix, color })
  }
  const beam = (a, b, w, color = iron, light = false) => {
    const start = vector(...a),
      end = vector(...b),
      diff = end.clone().sub(start)
    const center = start.lerp(end, 0.5)
    const q = new T.Quaternion().setFromUnitVectors(vector(0, 1, 0), diff.clone().normalize())
    block(...center.toArray(), w, diff.length() + 0.015, w, color, light, q)
  }
  function light(x, y, z, color = red, size = 1.8) {
    block(x, y, z, 0.14, 0.15, 0.14, color, true)
    halos.push({ x, y, z, color, size })
  }
  const steel = 0x999794
  function tower(x, z, width, h) {
    block(x, h / 2 - 2, z, width, h, width, 0x222329)
    const y = h - 2
    for (let i = 0; i < 3; i++)
      block(
        x,
        y + i * 0.51,
        z,
        width * (1 - i * 0.19),
        0.53,
        width * (1 - i * 0.19),
        i === 1 ? 0x414048 : iron,
      )
    for (let side = 0; side < 2; side++) {
      for (let a = -width * 0.42; a < width * 0.45; a += 0.53) {
        const px = x + (side ? a : -width * 0.502),
          pz = z + (side ? width * 0.502 : a)
        for (let b = 1; b < y - 0.5; b += 0.93)
          if (random() > 0.57) {
            block(
              px,
              b,
              pz,
              side ? 0.23 : 0.04,
              0.42,
              side ? 0.04 : 0.23,
              random() < 0.1 ? white : random() > 0.6 ? 0x998f7d : 0x535253,
              true,
            )
          }
      }
    }
    if (random() > 0.38) {
      block(x, y + 2.6, z, 0.09, 3, 0.09, steel)
      light(x, y + 4.1, z)
    }
  }
  function crane(x, z) {
    for (let sign of [-1, 1]) {
      beam([x + sign * 1.35, -1, z], [x, 4, z], 0.29, iron)
      beam([x, 5, z], [x + sign * 3.4, 6, z], 0.07, steel)
    }
    block(x, 5, z, 0.55, 5, 0.55, iron)
    block(x, 4.65, z, 2, 1.1, 1.25, 0x575458)
    block(x, 5, z + 0.65, 1.65, 0.28, 0.05, 0xe8d5ac, true)
    block(x + 1, 6, z, 10, 0.28, 0.38, iron)
    block(x - 3, 5.6, z, 1.65, 0.75, 1, 0x78221d)
    beam([x - 4, 6, z], [x, 7.6, z], 0.05, steel)
    beam([x + 6, 6, z], [x, 7.6, z], 0.05, steel)
    beam([x + 5, 6, z], [x + 5, 2, z], 0.04, steel)
    block(x + 5, 1.85, z, 0.45, 0.34, 0.38, 0xaca392)
    light(x, 7.65, z)
    light(x + 6, 6.2, z)
  }
  function container(x, y, z, color) {
    block(x, y, z, 3.35, 1.45, 1.46, color)
    for (let j = -1.5; j < 1.6; j += 0.26) block(x + j, y, z + 0.74, 0.055, 1.34, 0.046, 0x242324)
    block(x - 1.23, y + 0.34, z + 0.77, 0.39, 0.21, 0.02, steel)
  }
  function bridge(x, z) {
    for (const sign of [-1, 1]) {
      const side = z + sign * 2.68
      for (let end of [-1, 1]) {
        const a = x + end * 6.2
        block(a, 2.1, side, 0.52, 9.4, 0.53, 0x68676b)
        block(a, 0.42, side, 0.84, 2, 0.86)
        block(a, 6.15, z, 0.44, 0.32, 5.5, 0x595854)
        block(a, 5.8, z, 0.32, 0.055, 5.6, white, true)
        light(a, 6.9, side)
        for (let n = 1; n <= 6; n++) {
          const b = a - end * n
          const y = 2.45 + 4.2 * ((6 - n) / 6) ** 2
          const prev = 2.45 + 4.2 * ((7 - n) / 6) ** 2
          beam([b + end, prev, side], [b, y, side], 0.085, steel)
          beam([b, y, side], [b, 0.45, side], 0.045, steel)
        }
        beam([a, 6.6, side], [a + end * 3.5, 0.3, side + sign * 0.3], 0.08, steel)
      }
      beam([x - 0.25, 2.45, side], [x + 0.25, 2.45, side], 0.085, steel)
    }
  }
  function warehouse(x, z) {
    block(x, 1.1, z, 8, 4, 4.8, iron)
    block(x, 3.25, z, 8.3, 0.38, 5, 0x535258)
    for (let i = -3; i <= 3; i++) {
      block(x + i, 2.4, z + 2.42, 0.78, 0.37, 0.03, white, true)
      block(x + i, 3.48, z, 0.05, 0.05, 4.9, steel)
    }
    light(x - 3.8, 3.8, z)
  }
  // Waterfront, islands and piers.
  block(72, -1.85, -24, 210, 2.15, 14, 0x232327)
  for (let x = -26; x < 172; x += 4.5) {
    tower(x, -26, 3.5 + random(), 6 + random() * 17)
    if (random() > 0.3) tower(x, -21, 3.7, 5 + random() * 6)
    light(x, 0.3, -16.97, random() > 0.3 ? white : red, 2.6)
  }
  // The safehouse quay.
  const end = chapters.length * span
  block(end + 2, -1.7, 0, 19, 2.75, 17)
  warehouse(end + 4, -5.7)
  crane(end - 4, -7.4)
  for (let i = 0; i < 4; i++) {
    container(end - 4 + i * 3.5, 0.43, 6.5, i === 2 ? 0x722318 : iron)
    light(end - 4 + i * 3.5, 0.46, -3.2, white)
  }
  for (let j = 0; j < chapters.length; j++) {
    const x = j * span
    block(x + 24, -1.9, 17, 25, 2.45, 11)
    block(x + 24, -1.7, 0, 15, 2.2, 8, 0x2b2b31)
    if (j === 1) {
      for (let i = 0; i < 3; i++) tower(x + 19 + i * 4.6, 0, 4, 5 + i * 2.2)
      tower(x + 7, -13, 4.5, 8)
      bridge(x + 24, 9)
    } else {
      crane(x + 20, -1)
      for (let i = 0; i < 3; i++)
        for (let k = 0; k < 2; k++)
          container(x + 21 + i * 3.5, 0.18 + k * 1.48, 2, k === i ? 0x962a20 : 0x48484c)
      if (!j) bridge(x + 24, -9)
      else {
        block(x + 24, -1.2, -9, 19, 1.85, 10)
        warehouse(x + 22, -12.8)
        crane(x + 31, -13.6)
      }
    }
    warehouse(x + 28, 16)
    for (let i = 0; i < 4; i++) {
      container(x + 15 + i * 3.52, 0.04, 13.4, i % 3 ? 0x3c3b40 : 0x8d2820)
      light(x + 15 + i * 6, 0.18, 11.8, white, 2)
    }
    crane(x + 9, -18)
    crane(x + 34, -18)
    for (let i = -1; i <= 1; i++) {
      block(x + i * 3, -1.5, 0, 2, 2.7, 5.7)
      block(x + i * 3, -1.15, 0, 2.1, 0.15, 5.8, 0x76747a)
    }
    for (let r of [0, 1]) {
      for (let i = 7; i <= 41; i += 5) {
        const z = lane(i, r)
        block(x + i, -1.56, z, 0.93, 2.5, 4.5, 0x5b5958)
        block(x + i, -1.96, z, 1.25, 0.55, 5)
      }
      for (let i = 0; i < 48; i += 0.75) {
        const z = lane(i, r),
          next = lane(i + 0.75, r)
        if (!r && (i < 4 || i >= 44)) continue
        for (let side of [-1, 1]) {
          if (Math.abs(z) < 2.75 && (r ? side < 0 : side > 0) && i >= 4 && i < 44) continue
          const a = z + side * 2.65,
            b = next + side * 2.65
          beam([x + i, 0.09, a], [x + i + 0.75, 0.09, b], 0.19, 0x777576)
          beam([x + i, 0.38, a], [x + i + 0.75, 0.38, b], 0.075, steel)
          block(x + i, 0.23, a, 0.05, 0.32, 0.05, steel)
          if (i % 3 === 0) block(x + i, 0.42, a, 0.18, 0.05, 0.085, white, true)
        }
      }
      for (let i of r ? [0, 12, 24, 36] : [8, 15, 24, 33, 40]) {
        const z = lane(i, r) - 2.54
        block(x + i, 1.68, z, 0.085, 3.36, 0.085, steel)
        beam([x + i, 3.36, z], [x + i, 3.62, z + 0.6], 0.08, steel)
        block(x + i, 3.61, z + 0.75, 0.16, 0.09, 0.55, white, true)
        light(x + i, 3.56, z + 0.74, white, 2.6)
      }
    }
  }
  for (const [list, mat] of [
    [solid, new T.MeshLambertMaterial()],
    [lit, new T.MeshBasicMaterial()],
  ]) {
    const group = new T.InstancedMesh(new T.BoxGeometry(), mat, list.length)
    list.forEach(({ matrix, color }, i) => {
      group.setMatrixAt(i, matrix)
      group.setColorAt(i, new T.Color(color))
    })
    scene.add(group)
  }
  const stars = new T.InstancedMesh(
    new T.PlaneGeometry(),
    new T.MeshBasicMaterial({
      map: glow,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
    halos.length,
  )
  halos.forEach(({ x, y, z, size, color }, i) => {
    stars.setMatrixAt(
      i,
      new T.Matrix4()
        .makeRotationX(-0.63)
        .scale(vector(size, size, 1))
        .setPosition(x, y, z),
    )
    stars.setColorAt(i, new T.Color(color))
  })
  scene.add(stars)
}

function roads(scene) {
  const asphalt = texture(2048, 256, (ctx, w, h) => {
    ctx.fillStyle = '#25262b'
    ctx.fillRect(0, 0, w, h)
    for (let i = 0; i < 40000; i++) {
      ctx.fillStyle = i % 2 ? '#0003' : '#eee1'
      ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 4, 1)
    }
    for (let x = 0; x < w; x += w / 12) {
      const g = ctx.createRadialGradient(x, 90, 0, x, 90, 137)
      g.addColorStop(0, '#efe7d978')
      g.addColorStop(0.3, '#d0cbbb36')
      g.addColorStop(1, '#6a696700')
      ctx.fillStyle = g
      ctx.fillRect(x - 140, 0, 280, h)
    }
    ctx.fillStyle = '#c2c0b9'
    for (let y of [14, h - 17]) ctx.fillRect(0, y, w, 3)
    for (let i = 0; i < w; i += 64) ctx.fillRect(i, h / 2, 32, 3)
  })
  asphalt.anisotropy = 4
  const roadMat = new T.MeshBasicMaterial({ map: asphalt, side: T.DoubleSide })
  // Approach and exit continue beyond the playable forks.
  for (const x of [-10, chapters.length * span + 10]) {
    const deck = mesh(scene, new T.PlaneGeometry(20, 5.4), roadMat, x, 0, 0)
    deck.rotation.x = -pi / 2
    mesh(scene, new T.BoxGeometry(20, 2.75, 5.45), new T.MeshLambertMaterial({ color: iron }), x, -1.4, 0)
  }
  const lines = []
  const arrow = texture(128, 64, (ctx, w, h) => {
    const gradient = ctx.createLinearGradient(0, 0, 0, h)
    for (const [p, a] of [
      [0, 0],
      [0.43, 0.35],
      [0.48, 1],
      [0.52, 1],
      [0.57, 0.35],
      [1, 0],
    ])
      gradient.addColorStop(p, `rgba(255,50,27,${a})`)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#fff7eb'
    ctx.beginPath()
    for (let [x, y] of [
      [45, 20],
      [54, 20],
      [68, 32],
      [54, 44],
      [45, 44],
      [58, 32],
    ])
      ctx.lineTo(x, y)
    ctx.fill()
  })
  arrow.wrapS = T.RepeatWrapping
  arrow.repeat.x = 12
  for (let j = 0; j < chapters.length; j++) {
    const pair = []
    for (let route of [0, 1]) {
      const group = new T.Group()
      group.position.x = j * span
      scene.add(group)
      function strip(start, end, width, y, mat) {
        const geom = new T.PlaneGeometry(1, 1, 160, 1)
        const pos = geom.attributes.position
        for (let i = 0; i < pos.count; i++) {
          const x = start + (pos.getX(i) + 0.5) * (end - start)
          pos.setXYZ(i, x, y, lane(x, route) + pos.getY(i) * width)
        }
        return mesh(group, geom, mat)
      }
      strip(route ? 4 : 0, route ? 44 : span, 5.4, route * 0.007, roadMat)
      pair.push(
        strip(
          2,
          45,
          2.3,
          0.05,
          new T.MeshBasicMaterial({ map: arrow, transparent: true, depthWrite: false, side: T.DoubleSide }),
        ),
      )
    }
    lines.push(pair)
  }
  return (plan, time) => {
    arrow.offset.x = -time * 0.66
    lines.forEach((pair, i) => pair.forEach((line, r) => (line.visible = plan[i].route === r)))
  }
}
function truckModel(scene, glow) {
  const truck = new T.Group()
  scene.add(truck)
  const wheelSets = []
  const materials = new Map()
  function paint(color, light = false) {
    const key = color + ':' + light
    if (!materials.has(key))
      materials.set(
        key,
        light
          ? new T.MeshBasicMaterial({ color })
          : new T.MeshPhongMaterial({ color, shininess: 42, specular: 0x474749 }),
      )
    return materials.get(key)
  }
  const box = (x, y, z, w, h, d, c, round = 0, lit = false) =>
    mesh(
      truck,
      round ? new RoundedBoxGeometry(w, h, d, 2, round) : new T.BoxGeometry(w, h, d),
      paint(c, lit),
      x,
      y,
      z,
    )
  const silver = 0xc8c5be
  box(0, 0.69, 0, 6.1, 0.38, 2.15, iron, 0.09)
  box(-0.98, 1, 0, 4.12, 0.21, 2.36, black)
  box(-1, 2.28, 0, 3.45, 2.5, 2.16, 0x535257, 0.09)
  box(-1, 3.56, 0, 1.1, 0.04, 1.1, red, 0, true).rotation.y = pi / 4
  const cab = box(1.99, 1.65, 0, 1.94, 2.28, 2.18, silver, 0.18)
  box(2, 2.22, 0, 1.97, 0.84, 2.23, 0x11141b, 0.14)
  box(2.8, 2.24, 0, 0.12, 0.9, 2.25, silver)
  box(2, 2.81, 0, 1.83, 0.13, 2.15, white, 0.06)
  box(2.99, 1.26, 0, 0.11, 0.79, 1.2, black)
  for (let i = 0; i < 4; i++) box(3.055, 1.03 + i * 0.15, 0, 0.04, 0.035, 1.14, silver)
  box(3.04, 0.69, 0, 0.22, 0.26, 2.2, silver)
  for (let s of [-1, 1]) {
    box(1.64, 2.21, s * 1.12, 0.08, 0.84, 0.04, silver)
    box(1.96, 1.48, s * 1.095, 0.76, 0.18, 0.03, 0xb21f13)
    box(3, 0.97, 0.8 * s, 0.12, 0.31, 0.48, white, 0, true)
    box(-3.07, 0.76, 0.84 * s, 0.09, 0.25, 0.4, red, 0, true)
    box(-1, 2.3, s * 1.095, 3.04, 2.14, 0.08, iron, 0.08)
    for (let x of [-2.51, 0.51]) box(x, 2.32, 0, 0.13, 2.48, 2.25, silver)
    for (let y of [1.25, 3.36]) box(-1, y, s * 1.15, 3.14, 0.09, 0.08, silver)
    for (let [r, c] of [
      [0.87, silver],
      [0.75, black],
      [0.54, silver],
      [0.49, iron],
      [0.18, silver],
    ]) {
      mesh(
        truck,
        new T.CylinderGeometry(r, r, 0.08, 36),
        paint(c),
        -1,
        2.3,
        (1.2 - r * 0.07) * s,
      ).rotation.x = pi / 2
    }
    for (let i = 0; i < 4; i++) box(-1, 2.3, 1.23 * s, 1.09, 0.049, 0.07, silver).rotation.z = (i * pi) / 4
    for (let x of [-2.16, -0.88, 2.01]) {
      const wheel = new T.Group()
      truck.add(wheel)
      wheel.position.set(x, 0.54, s * 1.05)
      wheelSets.push(wheel)
      for (let [r, d, c] of [
        [0.54, 0.44, 0x0c0c0e],
        [0.32, 0.48, 0x999999],
        [0.24, 0.51, iron],
        [0.11, 0.54, silver],
      ]) {
        mesh(wheel, new T.CylinderGeometry(r, r, d, 24), paint(c)).rotation.x = pi / 2
      }
      mesh(wheel, new T.BoxGeometry(0.39, 0.04, 0.02), paint(0x828283), 0, 0, s * 0.28)
    }
    pool(truck, glow, white, 6, 1.45, 4.5, 0.07, s * 0.89, 0.9)
    pool(truck, glow, red, 3.3, 1.6, -3.53, 0.08, s * 0.89, 1.6)
  }
  // A cue is purely visual. The ghost is a second model without a controller.
  const ghost = new T.Group()
  scene.add(ghost)
  for (const [x, y, w, h, d] of [
    [0, 0.7, 6, 0.38, 2],
    [-1, 2.3, 3.45, 2.5, 2.16],
    [2, 1.7, 1.93, 2.36, 2.16],
  ]) {
    const geometry = new T.BoxGeometry(w, h, d)
    mesh(
      ghost,
      geometry,
      new T.MeshBasicMaterial({ color: white, transparent: true, opacity: 0.21, depthWrite: false }),
      x,
      y,
      0,
    )
    const edge = new T.LineSegments(new T.EdgesGeometry(geometry), new T.LineBasicMaterial({ color: white }))
    edge.position.set(x, y, 0)
    ghost.add(edge)
  }
  for (let x of [-2.16, -0.88, 2.01]) {
    mesh(
      ghost,
      new T.CylinderGeometry(0.54, 0.54, 2.43, 12),
      new T.MeshBasicMaterial({ color: white, wireframe: true, transparent: true, opacity: 0.29 }),
      x,
      0.54,
      0,
    ).rotation.x = pi / 2
  }
  const wave = mesh(
    truck,
    new T.RingGeometry(0.978, 1, 72),
    new T.MeshBasicMaterial({ color: white, transparent: true, depthWrite: false }),
    0,
    0.21,
    0,
  )
  wave.rotation.x = -pi / 2
  const shade = pool(truck, glow, black, 11, 5, 0, 0.065, 0)
  shade.material.blending = T.NormalBlending
  shade.material.opacity = 1.6
  const cue = mesh(truck, new T.RingGeometry(0.984, 1, 96), paint(red, true), 0, 0.14, 0)
  cue.rotation.x = -pi / 2
  const halo = pool(truck, glow, red, 1, 1, 0, 0.09, 0)
  const glowLight = new T.PointLight(red, 0, 6)
  glowLight.position.set(-2, 3, 2)
  truck.add(glowLight)
  return (instance, clock, alarm, signal, route) => {
    truck.position.fromArray(instance.position)
    truck.quaternion.fromArray(instance.rotation)
    wheelSets.forEach((w) => (w.rotation.z = -instance.position[0] / 0.54))
    const active = instance.attributes.Range > 0
    const radius = instance.attributes.Range * 0.12
    ghost.visible = signal === 'GameplayCue.Decoy'
    if (ghost.visible) {
      const x = truck.position.x + 6.7
      const local = x % span
      ghost.position.set(x, 0, lane(local, route))
      ghost.rotation.y = -Math.atan2(lane(local + 0.01, route) - lane(local - 0.01, route), 0.02)
    }
    cab.material = paint(signal === 'GameplayCue.Swap' ? 0xe62a19 : silver)
    wave.visible = signal === 'GameplayCue.Jam'
    const t = (clock * 1.1) % 1
    wave.scale.setScalar(t * radius)
    wave.material.opacity = 1 - t
    cue.visible = active
    halo.visible = active
    cue.scale.setScalar(radius)
    halo.scale.setScalar(radius * 2.8)
    glowLight.intensity = alarm ? 19 + Math.cos(clock * 8) * 6 : active ? 6 : 0
    return truck.position
  }
}

// Reflect the actual docks in a half-size render target. Only the water samples it.
function tide(scene, renderer) {
  const mirror = new T.WebGLRenderTarget(512, 512)
  const reflected = new T.OrthographicCamera()
  const uniforms = {
    reflection: { value: mirror.texture },
    time: { value: 0 },
    size: { value: new T.Vector2() },
  }
  const water = mesh(
    scene,
    new T.PlaneGeometry(260, 160),
    new T.ShaderMaterial({
      uniforms,
      vertexShader: `varying vec2 p;
    void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader: `varying vec2 p;
    uniform sampler2D reflection;
    uniform vec2 size;
    uniform float time;
    float hash(vec2 q){return fract(sin(dot(q,vec2(11.79,78.233)))*43758.5453);}
    void main(){
      vec2 uv=gl_FragCoord.xy/size;
      float a=hash(floor(p*vec2(3.,24.)+vec2(0.,time*3.)))-.5;
      float wave=sin(p.y*29.+p.x+time*2.)*.35+sin(p.x*4.+p.y*26.-time)*.15+a;
      vec3 col=texture2D(reflection,vec2(uv.x+wave*.004,1.-uv.y+wave*.036)).rgb;
      gl_FragColor=vec4(vec3(.004,.006,.009)+col*(.22+.19*wave)+.014*pow(abs(wave),4.),1.);
      #include <colorspace_fragment>
    }`,
    }),
    60,
    -2.18,
    0,
  )
  water.rotation.x = -pi / 2
  return (camera, aim, time, refresh) => {
    uniforms.time.value = time
    if (!refresh) return
    renderer.getDrawingBufferSize(uniforms.size.value)
    mirror.setSize(Math.ceil(uniforms.size.value.x * 0.55), Math.ceil(uniforms.size.value.y * 0.55))
    reflected.copy(camera)
    reflected.position.y = water.position.y * 2 - camera.position.y
    reflected.lookAt(aim.x, water.position.y * 2 - aim.y, aim.z)
    water.visible = false
    renderer.setRenderTarget(mirror)
    renderer.render(scene, reflected)
    renderer.setRenderTarget(null)
    water.visible = true
  }
}

export function harborView(canvas, context) {
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true })
  const scene = new T.Scene()
  scene.background = new T.Color(0x161823)
  scene.fog = new T.Fog(0x252630, 68, 111)
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 160)
  const key = new T.DirectionalLight(0xfff4e7, 2.45)
  key.position.set(-8, 17, 7)
  const rim = new T.DirectionalLight(0xc2d2fa, 1.8)
  rim.position.set(4, 7, -8)
  scene.add(key, rim, new T.HemisphereLight(0xdbdeed, 0x302d2b, 0.58))
  const glow = glowMap()
  city(scene, glow)
  const direction = roads(scene)
  const drive = truckModel(scene, glow)
  const reflect = tide(scene, renderer)
  const aim = vector(0, 0, 0),
    offset = vector(0, 0, 0)
  let previous = ''
  return function draw({ snapshot, plan, leg, mode, time, alarm, done, cue }) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const scale = Math.min(devicePixelRatio, 1.65, 1800 / w)
    if (canvas.width !== Math.floor(w * scale) || canvas.height !== Math.floor(h * scale))
      renderer.setSize(w * scale, h * scale, false)
    direction(plan, time)
    const position = drive(snapshot.instances[0], time, alarm, cue, plan[leg].route)
    const aspect = w / h
    const close = mode === 'follow' || (done && mode === 'harbor')
    const map = mode === 'map'
    const width = close ? Math.max(23, aspect * 15) : Math.max(46, aspect * (map ? 36 : 28))
    const height = width / aspect
    Object.assign(camera, { left: -width / 2, right: width / 2, top: height / 2, bottom: -height / 2 })
    camera.updateProjectionMatrix()
    if (close) aim.copy(position).add(vector(3, 1, 0))
    else aim.set(Math.max(leg * span + 15, position.x - 10), 1, 0)
    // Rise over the foreground skyline as the truck rounds the north side of an island.
    const north = T.MathUtils.smoothstep(-position.z, 0, 8)
    const elevation = 0.5 + north * (leg === 1 ? 1.45 : 0.67)
    offset.set(close ? -0.5 : map ? -0.06 : -0.26, map ? 2.8 : close ? elevation : 0.72, 1).setLength(69)
    camera.position.copy(aim).add(offset)
    camera.lookAt(aim)
    const key = [w, h, mode, leg, plan[leg].route, position.x, done].join('/')
    reflect(camera, aim, time, previous !== key)
    previous = key
    renderer.render(scene, camera)
    return [0, 1].map((route) => {
      const p = vector(leg * span + 24, 0.25, lane(24, route)).project(camera)
      return [(1 + p.x) * 50, (1 - p.y) * 50]
    })
  }
}
