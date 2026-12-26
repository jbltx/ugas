import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export const tau = Math.PI * 2
export const sat = (n) => Math.max(0, Math.min(1, n))
export const metal = (color, metalness = 0.7, roughness = 0.27) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })
export const lit = (color) => new T.MeshBasicMaterial({ color, toneMapped: false })

// Per-stage materials let a live theme change preserve every object's transform.
export function finishes() {
  const noire = { value: 0 }
  const body = new T.MeshPhysicalMaterial({ clearcoat: 0.68, clearcoatRoughness: 0.24 })
  const panel = metal(0, 0.68)
  return {
    noire,
    body,
    panel,
    steel: metal(0x999a9d, 0.86, 0.22),
    chrome: metal(0xe8e8ea, 0.94, 0.12),
    graphite: metal(0x27272a, 0.79, 0.32),
    rubber: metal(0x101012, 0.07, 0.66),
    glass: metal(0x141417, 0.68, 0.11),
    orange: metal(0xff5120, 0.41, 0.26),
    lamp: lit(0xff5120),
    white: lit(0xfff6eb),
    theme(dark) {
      noire.value = Number(dark)
      body.color.setHex(dark ? 0x222225 : 0xdbdbdd)
      body.metalness = dark ? 0.83 : 0.55
      body.roughness = dark ? 0.21 : 0.29
      panel.color.setHex(dark ? 0x373739 : 0x9e9ea2)
    },
  }
}
export function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
export function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geometry, material)
  m.position.set(x, y, z)
  parent.add(m)
  m.castShadow = !material.isMeshBasicMaterial && !material.transparent
  m.receiveShadow = true
  return m
}
const block = new T.BoxGeometry()
const ball = new T.SphereGeometry(1, 24, 16)
export function box(parent, material, x, y, z, w, h, d, bevel = 0) {
  if (bevel) return mesh(parent, new RoundedBoxGeometry(w, h, d, 2, bevel), material, x, y, z)
  const m = mesh(parent, block, material, x, y, z)
  m.scale.set(w, h, d)
  return m
}
export function oval(parent, mat, x, y, z, w, h = w, d = w) {
  const m = mesh(parent, ball, mat, x, y, z)
  m.scale.set(w, h, d)
  return m
}
export const drum = (g, m, x, y, z, r, h, n = 32, top = r) =>
  mesh(g, new T.CylinderGeometry(top, r, h, n), m, x, y, z)
export const ring = (g, m, x, y, z, r, edge, n = 40) =>
  mesh(g, new T.TorusGeometry(r, edge, 8, n), m, x, y, z)
export function rod(g, mat, a, b, r, tip = r, n = 10) {
  const v = new T.Vector3(...b).sub(new T.Vector3(...a))
  const part = drum(g, mat, 0, 0, 0, r, v.length(), n, tip)
  part.position.fromArray(a).addScaledVector(v, 0.5)
  part.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), v.normalize())
  return part
}
// Merge only rigid parts within a joint. Leave the animated child groups alone.
export function weld(g) {
  const bins = new Map()
  for (const m of [...g.children]) {
    if (!m.isMesh || m.material.transparent) continue
    m.updateMatrix()
    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
    geo.applyMatrix4(m.matrix)
    if (!bins.has(m.material)) bins.set(m.material, [])
    bins.get(m.material).push(geo)
    g.remove(m)
  }
  for (const [mat, parts] of bins) mesh(g, mergeGeometries(parts), mat)
  return g
}

// Smooth cross sections along local Y, for ceramic shells and tapered body panels.
// Each ring is [height, X radius, Z radius, X offset, Z offset].
export function shell(profile, power = 1, sides = 32) {
  const pos = [],
    uv = [],
    idx = []
  const round = (n) => Math.sign(n) * Math.abs(n) ** power
  profile.forEach(([y, w, d, x = 0, z = 0], j) => {
    for (let i = 0; i < sides; i++) {
      const a = (tau * i) / sides
      pos.push(x + w * round(Math.cos(a)), y, z + d * round(Math.sin(a)))
      uv.push(i / sides, j / (profile.length - 1))
      const k = j * sides + i,
        next = j * sides + ((i + 1) % sides)
      if (j) idx.push(k - sides, k, next, k - sides, next, next - sides)
    }
  })
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geo.setIndex(idx)
  geo.computeVertexNormals()
  return geo
}
function falloff() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d'),
    gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [r, a] of [
    [0, 1],
    [0.18, 0.83],
    [0.5, 0.31],
    [0.78, 0.062],
    [1, 0],
  ])
    gradient.addColorStop(r, 'rgba(255,255,255,' + a + ')')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  return new T.CanvasTexture(c)
}
let halo
export function glow(g, x, y, z, w, h = w, color = 0xff3c09, strength = 0.74) {
  const sprite = new T.Sprite(
    new T.SpriteMaterial({
      map: (halo ??= falloff()),
      color,
      opacity: strength,
      depthWrite: false,
      toneMapped: false,
      blending: T.AdditiveBlending,
    }),
  )
  g.add(sprite)
  sprite.position.set(x, y, z)
  sprite.scale.set(w, h, 1)
  return sprite
}
export function contact(g, x, y, z, w, d, alpha = 0.87) {
  const mat = new T.MeshBasicMaterial({
    map: (halo ??= falloff()),
    transparent: true,
    depthWrite: false,
    color: 0x030303,
    opacity: alpha,
  })
  const m = mesh(g, new T.PlaneGeometry(w, d), mat, x, y, z)
  return m.rotateX(-Math.PI / 2)
}
export function floor(g, y, size) {
  const plane = mesh(g, new T.PlaneGeometry(size, size), new T.ShadowMaterial({ opacity: 0.36 }), 0, y)
  return plane.rotateX(-Math.PI / 2)
}
// The clock comes from the host, so a paused scene is fully reproducible.
export function particles(g, count, color, size, opacity) {
  const geom = new T.BufferGeometry()
  const buffer = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage)
  geom.setAttribute('position', buffer)
  const material = new T.PointsMaterial({
    size,
    color,
    map: (halo ??= falloff()),
    opacity,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    sizeAttenuation: false,
  })
  const cloud = new T.Points(geom, material)
  cloud.frustumCulled = false
  g.add(cloud)
  return (enabled, place) => {
    cloud.visible = enabled
    if (!enabled) return
    for (let i = 0; i < count; i++) place(buffer, i)
    buffer.needsUpdate = true
  }
}
