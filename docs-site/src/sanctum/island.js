import { banners } from './banners.js'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { contact, finish, glow, group, mesh, model, randomSource, seal, tau } from './materials.js'

// Batch the masonry and garden once. Each material keeps its own theme colors.
function mason(root) {
  const groups = new Map()
  function place(geo, mat, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1, rz = 0, rx = 0) {
    const shape = geo.index ? geo.toNonIndexed() : geo.clone()
    shape.scale(sx, sy, sz).rotateZ(rz).rotateX(rx).rotateY(ry).translate(x, y, z)
    if (!groups.has(mat)) groups.set(mat, [])
    groups.get(mat).push(shape)
  }
  function build() {
    groups.forEach((parts, mat) => {
      mesh(root, mergeGeometries(parts), mat)
      for (const g of parts) g.dispose()
    })
    groups.clear()
  }
  return { place, build }
}

export function sanctum(scene, art) {
  const random = randomSource(614),
    root = group(scene)
  const { place, build } = mason(root)
  const wind = banners(root)
  const themeColors = new Map()
  function surface(light, dark, metal = 0.12, rough = 0.7, pattern = true) {
    const mat = finish(light, metal, rough)
    if (pattern) {
      mat.map = art.slate
      mat.bumpMap = art.slate
      mat.bumpScale = 0.13
    }
    themeColors.set(mat, [light, dark])
    return mat
  }
  const paving = [
    surface(0xd1e0eb, 0x524969),
    surface(0xb6c5d0, 0x3b384c),
    surface(0xe6e7dd, 0x61586b),
    surface(0xb4c8dc, 0x423b59),
  ]
  const rim = surface(0xe6f2fe, 0x746a83, 0.22, 0.48)
  const rock = surface(0x657791, 0x312839, 0.12, 0.73)
  const wall = surface(0x8495ab, 0x464056, 0.4, 0.38)
  const bed = surface(0x617282, 0x261f33)
  const drift = surface(0xf4fbff, 0x393040, 0.04, 0.94, false)
  const bronze = finish(0xa55c23, 0.66, 0.31)
  const gold = finish(0xf3b853, 0.65, 0.32)
  const dark = finish(0x202233, 0.51, 0.43)
  const rockGeo = new T.DodecahedronGeometry(1, 0)
  const crystal = new T.OctahedronGeometry(1)
  const cube = new T.BoxGeometry()
  function block(w, h, d, m, x, y, z, angle = 0, bevel = 0.045, roll = 0) {
    const g = bevel ? new RoundedBoxGeometry(w, h, d, 1, bevel) : new T.BoxGeometry(w, h, d)
    place(g, m, x, y, z, angle, 1, 1, 1, roll)
  }
  function disc(r, h, m, y, x = 0, z = 0, edges = 96) {
    place(new T.CylinderGeometry(r, r, h, edges), m, x, y, z)
  }
  function band(r, w, m, y, x = 0, z = 0) {
    place(new T.TorusGeometry(r, w, 6, 96).rotateX(Math.PI * 0.5), m, x, y, z)
  }
  // Broken floating plateau, with a deliberately uneven outer silhouette.
  const cliff = new T.CylinderGeometry(0.85, 0.3, 1, 6)
  function crag(x, z, r, y, h) {
    const angle = random() * tau
    place(cliff, rock, x, y - h / 2 - 0.65, z, angle, r * 0.83, h, r * 0.83)
    for (let i = 0; i < 8; i++) {
      const a = (tau * i) / 8
      place(
        cliff,
        i % 2 ? bed : wall,
        x + r * 0.73 * Math.sin(a),
        y - h * 0.5 - random() * 0.6 - 1.24,
        z + r * 0.73 * Math.cos(a),
        a,
        r * 0.45,
        h * (0.74 + random() * 0.21),
        r * 0.45,
        0.18 * (random() - 0.5),
      )
    }
    const height = r * 1.45
    model(art, 'bluff', root, height, x, y - height * 0.78, z, angle)
  }
  for (let i = 0; i < 26; i++) {
    const a = (i * tau) / 26
    const r = 6.85 + random() * 0.4
    crag(Math.cos(a) * r, Math.sin(a) * r, 1 + random() * 0.9, -0.4 - random() * 0.55, 4 + random() * 6)
  }
  for (const [x, z, r, y, h] of [
    [-14, 0, 3.2, -0.1, 16],
    [-9, -10, 3.1, -1, 15],
    [9, -10, 3, -2, 14],
    [14, -2, 3, -1, 17],
    [14, 5, 2, -4, 12],
    [-7, 12, 4, -3, 12],
    [-14, 8, 3, -5, 12],
    [-3, -19, 3, 0, 22],
  ]) {
    crag(x, z, r, y, h)
    model(art, 'beacon', root, r * 1.42, x, y, z, 0.55)
  }
  disc(7.95, 2.2, rock, -1.28, 0, 0, 12)
  disc(7.79, 0.4, wall, -0.4, 0, 0, 12)
  disc(7.65, 0.24, bed, -0.23, 0, 0, 24)
  for (let i = -6; i <= 6; i++)
    for (let j = -6; j <= 6; j++) {
      const x = i * 1.18,
        z = j * 1.18,
        r = Math.hypot(x, z)
      if (r > 7.35 || r < 2.25) continue
      const chance = random()
      const mat = paving[Math.floor(random() * 4)]
      if (chance < 0.26) {
        for (let a = -1; a <= 1; a += 2) block(0.574, 0.23, 1.16, mat, x + a * 0.295, -0.13, z, 0, 0.023)
      } else block(1.157, 0.22, 1.157, mat, x, -0.12 - random() * 0.02, z, ((i + j) * Math.PI) / 2, 0.035)
    }
  // A raised compass rose with separate metal fillets and inlaid stone sectors.
  disc(3.23, 0.24, bed, -0.075)
  disc(3.08, 0.18, wall, 0.015)
  disc(2.98, 0.13, paving[0], 0.07)
  disc(2.64, 0.17, bed, 0.058)
  disc(2.54, 0.17, paving[1], 0.063)
  disc(2.1, 0.18, paving[0], 0.064)
  for (const [r, w, mat] of [
    [3.16, 0.043, bronze],
    [3.03, 0.038, gold],
    [2.69, 0.048, bronze],
    [2.6, 0.019, gold],
    [2.1, 0.025, gold],
    [1.94, 0.011, bronze],
    [0.67, 0.016, gold],
  ])
    band(r, w, mat, r > 3.1 ? 0.05 : r > 3 ? 0.104 : 0.155)
  for (let i = 0; i < 96; i++) {
    const a = (i * tau) / 96,
      x = Math.sin(a),
      z = Math.cos(a)
    place(cube, i % 3 ? bronze : gold, x * 2.43, 0.151, z * 2.43, a, 0.034, 0.012, i % 3 ? 0.075 : 0.2)
    if (i % 4 === 0) {
      place(cube, wall, x * 2.84, 0.139, z * 2.84, a, 0.022, 0.01, 0.31)
      place(crystal, i % 12 ? bronze : gold, x * 2.28, 0.159, z * 2.28, a, 0.065, 0.024, 0.108)
    }
    if (i % 12 === 0) {
      place(crystal, bronze, x * 1.17, 0.162, z * 1.17, a, 0.23, 0.011, i % 24 ? 0.54 : 0.9)
      place(crystal, gold, x * 1.17, 0.17, z * 1.17, a, 0.16, 0.013, i % 24 ? 0.49 : 0.81)
      place(crystal, dark, x * 1.17, 0.18, z * 1.17, a, 0.085, 0.009, i % 24 ? 0.41 : 0.66)
    }
  }
  disc(0.54, 0.03, bronze, 0.17)
  disc(0.5, 0.034, wall, 0.17)
  for (let i = 0; i < 4; i++)
    place(crystal, gold, 0, 0.193, 0, (i * Math.PI) / 4, 0.07, 0.016, i % 2 ? 0.24 : 0.43)

  // The western steps lead up through a real hollow arch.
  for (let i = 0; i < 7; i++) {
    const z = -3.65 - i * 0.45,
      h = 0.145 * (i + 1),
      w = 5.4 - i * 0.15
    block(w, h, 1, rim, 0, h * 0.5 - 0.03, z)
    block(w, 0.035, 0.045, bronze, 0, h - 0.094, z + 0.5, 0, 0)
    for (const side of [-1, 1]) {
      block(0.52, h + 0.3, 0.58, wall, side * w * 0.5, h * 0.5 + 0.08, z + 0.17)
      block(0.54, 0.06, 0.59, bronze, side * w * 0.5, h + 0.228, z + 0.17, 0, 0.015)
    }
  }
  block(5, 1.17, 2.48, paving[1], 0, 0.505, -6.68)
  model(art, 'gate', root, 5.58, 0, 1.04, -6.71)
  const portal = group(root, 0, 3.11, -6.77)
  const gateSeal = seal(portal, art.glyph, 2.25, 0x47ceff, 0, 0, 0.095)
  gateSeal.rotation.x = 0
  const inner = glow(portal, 0x31caff, 3.8, 0.61, 0, 0, 0.07)
  const pool = glow(root, 0x3dd7ff, 4, 0.42, 0, 1.44, -6.12)
  const halo = glow(root, 0xff7928, 2, 0.75, 0, 6.19, -6.28)
  const shine = seal(root, art.glyph, 5.48, 0xffad63, 0, 0.21, 0)

  const crystals = []
  function shard(x, z, h) {
    model(art, 'quartz', root, h, x, -0.15, z, random() * 1.7 - 0.6)
    contact(root, x, 0.016, z, h * 1.52, h * 1.12)
    crystals.push(glow(root, 0x65ccff, h * 1.39, 0.46, x, h * 0.6, z + 0.26))
  }
  const glints = []
  for (const side of [-1, 1]) {
    for (const [x, z, h] of [
      [3.9, -5, 3.25],
      [6.57, 0.95, 2.44],
      [3.8, 5.34, 1.6],
    ]) {
      model(art, 'beacon', root, h, side * x, -0.04, z, side * -0.5)
      contact(root, side * x, 0.025, z, 2, 1.5)
      glints.push(glow(root, 0xff6622, 1.25, 0.64, side * x, h * 0.865, z + 0.09))
    }
    shard(side * 5.15, -3.5, side > 0 ? 2.25 : 1.65)
    shard(side * 4.81, 4.06, 1.18)
    shard(side * 6.32, -1, 1.42)
  }
  // Snow cornices, broken paving and trees at different heights around the rim.
  function fir(x, y, z, h) {
    model(art, 'fir', root, h, x, y, z, random() * tau)
    contact(root, x, 0.024, z, h * 0.83, h * 0.74)
  }
  for (const [x, y, z, h] of [
    [-6, -3, -3, 6.5],
    [-6.4, -1, -2.5, 4.5],
    [-5, -0.3, -5.8, 3.5],
    [5.6, -0.35, -5.8, 5.6],
    [6.32, -0.5, -4, 4.4],
    [-6.8, -0.52, 2.6, 3],
    [-5.8, -0.2, 3.7, 2.65],
    [5.82, -0.58, 3.9, 2.94],
    [5.4, -0.56, 4.7, 2.28],
    [-2.58, -0.6, 6.73, 1.83],
    [-13, 0.25, 1, 4.8],
    [13, -0.5, -3, 5.3],
  ])
    fir(x, y, z, h)
  for (const side of [-1, 1]) {
    for (const [x, z, size] of [
      [4.8, -4.4, 4.8],
      [6, -1.7, 4],
      [5.4, 3.45, 3.4],
      [4, 5.4, 2.7],
      [3.64, -3.7, 2.3],
    ])
      contact(root, x * side, 0.022, z, size, size, 0.68)
  }
  for (let i = 0; i < 310; i++) {
    const a = random() * tau,
      x = Math.sin(a),
      z = Math.cos(a)
    if (Math.abs(x) < 0.24) continue
    const r = 5.8 + random() * 2
    const s = 0.16 + random() ** 2 * 0.83
    if (i % 19 === 0) model(art, 'bluff', root, 1.45, x * r, -0.71, z * r, a)
    if (i % 4 === 0) place(rockGeo, rock, x * r, 0.04, z * r, a, s, s * 0.9, s * 0.84)
    place(rockGeo, drift, x * r, i % 4 === 0 ? s * 0.68 : -0.04, z * r, a, s * 1.14, s * 0.32, s * 0.93)
  }
  for (let i = 0; i < 215; i++) {
    const a = random() * tau,
      r = 3.45 + random() * 3.4,
      s = 0.024 + random() ** 3 * 0.13
    place(rockGeo, i % 3 ? wall : drift, Math.sin(a) * r, 0, Math.cos(a) * r, a, s, s * 0.51, s * 0.71)
  }
  build()
  return {
    theme(noire) {
      themeColors.forEach(([a, b], m) => m.color.setHex(noire ? b : a))
      for (const fx of [gateSeal, inner, pool, ...crystals])
        fx.material.color.setHex(noire ? 0xbf65ff : 0x51cfff)
    },
    update(t, awake, close) {
      wind(t)
      portal.visible = pool.visible = awake
      gateSeal.rotation.z = t * 0.21
      inner.material.opacity = 0.63 + 0.09 * Math.sin(t * 2)
      halo.material.opacity = 0.57 + 0.17 * Math.sin(2 * t)
      shine.visible = awake && !close
      shine.rotation.z = t * 0.061
      shine.material.opacity = 0.21 + 0.064 * Math.cos(t * 2.3)
      glints.forEach((g, i) => (g.material.opacity = 0.49 + 0.18 * Math.cos(i + t * 3)))
    },
  }
}
