import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

const tau = Math.PI * 2

// Studio softboxes reflected in the enamel, metal and glass. No remote assets.
export function studio() {
  const w = 256,
    h = 128,
    pixels = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w,
        v = y / h
      let light = 0.055 + 0.48 * Math.max(0, v - 0.45)
      if (v > 0.84) light += 1.25
      if (v > 0.53 && v < 0.8) {
        if ((u > 0.1 && u < 0.14) || (u > 0.56 && u < 0.595) || (u > 0.89 && u < 0.9)) light += 5.5
        if ((u > 0.28 && u < 0.36) || (u > 0.72 && u < 0.82)) light += 1.8
      }
      if (v > 0.48 && v < 0.497) light += 1.6
      pixels.set([light, light * 1.01, light * 1.06, 1], (y * w + x) * 4)
    }
  const env = new T.DataTexture(pixels, w, h, T.RGBAFormat, T.FloatType)
  env.mapping = T.EquirectangularReflectionMapping
  env.needsUpdate = true
  return env
}
const paint = (color, metalness = 0.2, roughness = 0.22) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })
const basic = (color) => new T.MeshBasicMaterial({ color })
const red = paint(0xda0604, 0.31, 0.18),
  white = paint(0xebe9e3, 0.18, 0.21),
  steel = paint(0xaeb5be, 0.87, 0.22)
const dark = paint(0x141619, 0.77, 0.24),
  mid = paint(0x484d54, 0.62, 0.36),
  black = paint(0x08090c, 0.28, 0.46)
const neon = basic(0xff2410),
  ivory = paint(0xa5a6a9, 0.44, 0.28)
const obj = (parent, geometry, mat, x = 0, y = 0, z = 0) => {
  const mesh = new T.Mesh(geometry, mat)
  parent.add(mesh)
  mesh.position.set(x, y, z)
  return mesh
}
const box = (g, m, x, y, z, w, h, d, edge = 0) =>
  obj(g, edge ? new RoundedBoxGeometry(w, h, d, 2, edge) : new T.BoxGeometry(w, h, d), m, x, y, z)
const cylinder = (g, m, x, y, z, r, h, n = 48) => obj(g, new T.CylinderGeometry(r, r, h, n), m, x, y, z)
const ring = (g, m, r, y, t) => obj(g, new T.TorusGeometry(r, t, 8, 80), m, 0, y).rotateX(Math.PI / 2)
const sphere = (g, m, x, y, z, r) => obj(g, new T.SphereGeometry(r, 28, 18), m, x, y, z)
const lathe = (g, m, profile) =>
  obj(
    g,
    new T.LatheGeometry(
      profile.map(([r, y]) => new T.Vector2(r, y)),
      48,
    ),
    m,
  )

// Batch each rigid model by material. Active objects can still move independently.
function batch(group, casts = true) {
  const bins = new Map()
  for (const part of group.children) {
    part.updateMatrix()
    const geo = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry
    geo.applyMatrix4(part.matrix)
    if (!bins.has(part.material)) bins.set(part.material, [])
    bins.get(part.material).push(geo)
  }
  group.clear()
  for (const [material, geometries] of bins) {
    const mesh = obj(group, mergeGeometries(geometries), material)
    mesh.receiveShadow = true
    mesh.castShadow = casts
  }
  return group
}
function chess(m, kind) {
  const g = new T.Group()
  const height = { king: 1.25, queen: 1.13, bishop: 0.98, pawn: 0.71, rook: 0.78 }[kind]
  const body = lathe(g, m, [
    [0, 0],
    [0.32, 0],
    [0.362, 0.022],
    [0.37, 0.07],
    [0.356, 0.105],
    [0.326, 0.12],
    [0.322, 0.147],
    [0.348, 0.162],
    [0.35, 0.193],
    [0.326, 0.218],
    [0.26, 0.24],
    [0.235, 0.28],
    [0.178, 0.335],
    [0.147, 0.425],
    [0.119, 0.56],
    [0.11, 0.68],
    [0.124, 0.745],
    [0.147, 0.795],
    [0.205, 0.813],
    [0.24, 0.84],
    [0.24, 0.88],
    [0.212, 0.902],
    [0.178, 0.915],
    [0.174, 0.955],
    [0.203, 0.97],
    [0.201, 1],
    [0, 1],
  ])
  body.scale.y = height
  ring(g, steel, 0.339, 0.145 * height, 0.018)
  ring(g, steel, 0.223, 0.882 * height, 0.013)
  if (kind === 'pawn') sphere(g, m, 0, height + 0.18, 0, 0.247)
  if (kind === 'king' || kind === 'queen') {
    lathe(g, m, [
      [0, 0],
      [0.18, 0],
      [0.166, 0.045],
      [0.19, 0.126],
      [0.256, 0.22],
      [0.256, 0.27],
      [0.221, 0.29],
      [0, 0.29],
    ]).position.y = height
    ring(g, steel, 0.247, height + 0.22, 0.014)
    if (kind === 'king') {
      sphere(g, m, 0, height + 0.275, 0, 0.14).scale.y = 0.6
      box(g, m, 0, height + 0.5, 0, 0.094, 0.395, 0.094, 0.016)
      box(g, m, 0, height + 0.55, 0, 0.31, 0.092, 0.094, 0.016)
    } else {
      for (let i = 0; i < 9; i++)
        sphere(g, m, Math.cos((i * tau) / 9) * 0.222, height + 0.3, Math.sin((i * tau) / 9) * 0.222, 0.055)
      sphere(g, m, 0, height + 0.32, 0, 0.11)
    }
  }
  if (kind === 'bishop') {
    lathe(g, m, [
      [0, 0],
      [0.15, 0],
      [0.21, 0.112],
      [0.221, 0.194],
      [0.215, 0.27],
      [0.18, 0.35],
      [0.04, 0.524],
      [0, 0.54],
    ]).position.y = height
    sphere(g, m, 0, height + 0.546, 0, 0.067)
    box(g, dark, 0.077, height + 0.348, 0.129, 0.032, 0.245, 0.11).rotation.z = -0.52
  }
  if (kind === 'rook') {
    cylinder(g, m, 0, height + 0.104, 0, 0.263, 0.245)
    cylinder(g, dark, 0, height + 0.23, 0, 0.169, 0.016)
    for (let i = 0; i < 7; i++)
      box(
        g,
        m,
        0.21 * Math.sin((i * tau) / 7),
        height + 0.28,
        0.21 * Math.cos((i * tau) / 7),
        0.117,
        0.151,
        0.106,
        0.012,
      ).rotation.y = (i * tau) / 7
  }
  return batch(g)
}
const unitModels = new Map()
export function model({ kind, color }) {
  const key = kind + color
  if (!unitModels.has(key)) {
    const m = color === 'red' ? red : white
    unitModels.set(key, chess(m, kind))
  }
  return unitModels.get(key).clone()
}

export function base() {
  const g = new T.Group()
  for (const [m, y, width, height, r] of [
    [dark, -0.49, 7.55, 0.23, 0.095],
    [neon, -0.364, 7.57, 0.029, 0.014],
    [mid, -0.302, 7.65, 0.09, 0.035],
    [dark, -0.214, 7.72, 0.18, 0.044],
    [steel, -0.125, 7.68, 0.027, 0.012],
    [black, -0.077, 7.5, 0.093, 0.027],
  ])
    box(g, m, 0, y, 0, width, height, width, r)
  for (let i = -3; i <= 3; i++)
    for (let j = -3; j <= 3; j++) {
      const light = (i + j) % 2 !== 0
      box(g, light ? ivory : dark, i, -0.047, j, 0.993, 0.096, 0.993, 0.023)
    }
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      cylinder(g, steel, a * 3.603, -0.025, b * 3.603, 0.068, 0.026, 12)
      cylinder(g, dark, a * 3.603, -0.009, b * 3.603, 0.033, 0.009, 6)
    }
    for (let i = -3; i <= 3; i++) {
      box(g, steel, i, -0.021, a * 3.607, 0.026, 0.01, 0.119)
      box(g, steel, a * 3.607, -0.021, i, 0.119, 0.01, 0.026)
      box(g, neon, i, -0.209, a * 3.863, 0.09, 0.032, 0.015)
      box(g, neon, a * 3.863, -0.209, i, 0.015, 0.032, 0.09)
    }
  }
  return batch(g, false)
}
