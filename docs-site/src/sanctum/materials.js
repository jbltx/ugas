import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export const tau = Math.PI * 2
export const path = 'assets/sanctum/'
export const motions = ['idle', 'run', 'cast', 'strike', 'heal', 'fall']
export function randomSource(seed) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
}

export async function loadArt(progress) {
  const models = [
    'pilgrim',
    'guardian-rig',
    'sentinel-rig',
    'oracle-rig',
    'brand',
    'elixir',
    'gate',
    'beacon',
    'coffer',
    'fir',
    'bluff',
    'quartz',
  ]
  const textures = ['frost', 'night', 'slate', 'glyph']
  const loader = new GLTFLoader(),
    images = new T.TextureLoader()
  const total = models.length + motions.length + textures.length
  let loaded = 0
  const all = [...models, ...motions, ...textures]
  const entries = await Promise.all(
    all.map(async (name) => {
      let art
      if (textures.includes(name)) {
        art = await images.loadAsync(path + name + '.webp')
        art.colorSpace = T.SRGBColorSpace
        if (name === 'slate') {
          art.wrapS = art.wrapT = T.RepeatWrapping
          art.anisotropy = 8
        }
      } else {
        const motion = motions.includes(name)
        const glb = await loader.loadAsync(path + (motion ? 'anim-' : '') + name + '.glb')
        art = motion ? glb.animations[0] : glb.scene
      }
      progress(++loaded / total)
      return [name, art]
    }),
  )
  return Object.fromEntries(entries)
}

export function group(parent, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
export function mesh(parent, geo, mat, x = 0, y = 0, z = 0) {
  const m = new T.Mesh(geo, mat)
  parent.add(m)
  m.position.set(x, y, z)
  m.receiveShadow = m.castShadow = !mat.transparent && !mat.isMeshBasicMaterial
  return m
}
export const finish = (color, metalness = 0.15, roughness = 0.65) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })
export function model(art, name, parent, height, x = 0, y = 0, z = 0, yaw = 0) {
  const obj = art[name].clone()
  obj.traverse((m) => {
    if (m.isMesh) {
      m.receiveShadow = m.castShadow = true
      m.material.side = T.DoubleSide
    }
  })
  const bounds = new T.Box3().setFromObject(obj)
  const size = height / (bounds.max.y - bounds.min.y)
  const mount = group(parent, x, y, z)
  mount.rotation.y = yaw
  obj.position.y = -size * bounds.min.y
  obj.scale.setScalar(size)
  mount.add(obj)
  return mount
}

function radial() {
  const data = new Uint8Array(128 * 128 * 4)
  for (let i = 0; i < 128 * 128; i++) {
    const r = Math.hypot((i % 128) - 63.5, Math.floor(i / 128) - 63.5) / 64
    data.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - r) ** 3)], 4 * i)
  }
  const texture = new T.DataTexture(data, 128, 128)
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}
const lightMap = radial()
export function glow(parent, color, diameter, opacity, x = 0, y = 0, z = 0) {
  const sprite = new T.Sprite(
    new T.SpriteMaterial({
      map: lightMap,
      color,
      opacity,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  )
  sprite.position.set(x, y, z)
  sprite.scale.setScalar(diameter)
  parent.add(sprite)
  return sprite
}
export function contact(parent, x, y, z, w, d, opacity = 0.85) {
  const mat = new T.MeshBasicMaterial({
    map: lightMap,
    color: 0x050719,
    transparent: true,
    opacity,
    depthWrite: false,
  })
  const plane = mesh(parent, new T.PlaneGeometry(w, d), mat, x, y, z)
  plane.rotation.x = -Math.PI / 2
  return plane
}
export function seal(parent, map, size, color, x, y, z) {
  const mat = new T.MeshBasicMaterial({
    map,
    blending: T.AdditiveBlending,
    color,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    toneMapped: false,
  })
  const decal = mesh(parent, new T.PlaneGeometry(size, size), mat, x, y, z)
  decal.rotation.x = -Math.PI / 2
  return decal
}

// Keep the warm enamel and gold details intact, replacing just the neutral
// stone or armor with a cool, dark reflective surface under moonlight.
export function palette(art) {
  const night = { value: 0 }
  for (const id of ['gate', 'beacon', 'pilgrim', 'bluff', 'fir', 'quartz']) {
    art[id].traverse((o) => {
      if (!o.isMesh) return
      const m = o.material
      const hero = id === 'pilgrim'
      m.customProgramCacheKey = () => id
      m.onBeforeCompile = (s) => {
        s.uniforms.night = night
        s.fragmentShader =
          'uniform float night;\n' +
          s.fragmentShader
            .replace(
              '#include <map_fragment>',
              `
    #include <map_fragment>
    vec3 c = diffuseColor.rgb;
    float mask = night*(1.-smoothstep(0.05,.45,(c.r-c.b)/max(.05,c.r)));
    ${id === 'quartz' ? 'mask=0.; diffuseColor.rgb=mix(c,vec3(.67*c.b,.26*c.g,1.12*c.b),night); c=diffuseColor.rgb;' : ''}
    diffuseColor.rgb = mix(c, vec3(.032,.036,.062)*(.16+dot(c,vec3(.6,.68,.72))), mask);
    `,
            )
            .replace(
              '#include <roughnessmap_fragment>',
              `
    #include <roughnessmap_fragment>
    roughnessFactor=mix(roughnessFactor,${hero ? '.23' : '.41'},mask);
    `,
            )
            .replace(
              '#include <metalnessmap_fragment>',
              `
    #include <metalnessmap_fragment>
    metalnessFactor=mix(metalnessFactor,${hero ? '.67' : '.32'},mask);
    `,
            )
      }
    })
  }
  return (dark) => {
    night.value = Number(dark)
  }
}
