import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mesh, metal, glow, tau, lit } from './kit.js'

// Cut each band separately. Discontinuous normals give the polished facets their own reflections.
function cut(points, bands) {
  const positions = [],
    colors = []
  function vertex(i, [size, z, shade]) {
    const [x, y] = points[i % points.length]
    positions.push(x * size, y * size, z)
    colors.push(shade, shade, shade)
  }
  for (let j = 1; j < bands.length; j++) {
    const low = bands[j - 1],
      high = bands[j]
    for (let i = 0; i < points.length; i++) {
      vertex(i, low)
      vertex(i + 1, low)
      vertex(i, high)
      if (high[0]) {
        vertex(i, high)
        vertex(i + 1, low)
        vertex(i + 1, high)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  g.computeVertexNormals()
  return g
}
function profile(n, radius) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i * tau) / n
    return [-Math.sin(a) * radius(i), Math.cos(a) * radius(i)]
  })
}
function pieces() {
  const diamond = [
    [0, 0.45],
    [-0.171, 0.228],
    [-0.36, 0],
    [-0.174, -0.222],
    [0, -0.45],
    [0.174, -0.222],
    [0.36, 0],
    [0.171, 0.228],
  ]
  const prism = cut(diamond, [
    [1, 0, 0.36],
    [0.945, 0.047, 1],
    [0.776, 0.091, 0.82],
    [0.554, 0.162, 0.44],
    [0.46, 0.17, 0.52],
    [0, 0.217, 0.92],
  ])
  // Alternating refraction under the table of the stone.
  const colors = prism.attributes.color
  for (let i = 0; i < colors.count; i++) {
    const v = colors.getX(i) * (0.73 + 0.701 * Math.sin(17 * Math.floor(i / 3) + (i % 3)))
    colors.setXYZ(i, v * 0.98, v, v * 1.025)
  }
  const star = cut(
    profile(10, (i) => (i % 2 ? 0.237 : 0.455)),
    [
      [1, 0, 0.5],
      [0.97, 0.025, 1],
      [0, 0.285, 0.95],
    ],
  )
  const hex = cut(
    profile(6, () => 0.428),
    [
      [1, 0, 0.24],
      [0.992, 0.064, 0.63],
      [0.948, 0.12, 1.42],
      [0.88, 0.149, 0.87],
      [0.85, 0.156, 0.45],
      [0.79, 0.164, 1.37],
      [0.746, 0.139, 0.62],
      [0.705, 0.098, 0.092],
      [0, 0.098, 0.154],
    ],
  )
  const cube = new RoundedBoxGeometry(0.782, 0.8, 0.38, 6, 0.136)
  return [prism, cube, star, new T.SphereGeometry(0.394, 48, 36), hex]
}

// Caustics and internal highlights move with each gem. Keep the surface BRDF
// for the outer reflections and use local coordinates for the light inside.
function crystal(material, light) {
  material.customProgramCacheKey = () => light
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 stone;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nstone = position;')
    shader.fragmentShader =
      'varying vec3 stone;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n' + light,
      )
  }
  return material
}
const cushion = `
  vec2 corner = abs(stone.xy) - vec2(.25, .26);
  float d = length(max(corner, 0.)) + min(max(corner.x,corner.y),0.);
  float bevel = 1. - smoothstep(.008, .033, abs(d - .06));
  float shoulder = 1. - smoothstep(.005, .027, abs(d - .116));
  float below = 1. - smoothstep(-.35,.29,stone.y);
`

export function build(scene, camera, m, canvas) {
  camera.position.set(0, 0, 10)
  const shapes = pieces()
  const diamond = crystal(
    metal(0xf6f7fa, 0.68, 0.073),
    `
    float rim = abs(stone.x) / .36 + abs(stone.y) / .45;
    float flash = 1. - smoothstep(0., .055,abs(stone.y));
    float cut = smoothstep(.37,.89,rim);
    totalEmissiveRadiance += vec3(.85,.9,1.) * vColor.rgb *
      (.025 + cut * .43 + .36 * flash + (1.-step(0.,stone.y)) * .3);
  `,
  )
  const frost = crystal(
    metal(0xadadb1, 0.65, 0.22),
    cushion +
      `
    float scatter = pow(below,3.) + bevel * .43 + shoulder * .56;
    float ice = fract(sin(dot(floor(stone.xy * 127.), vec2(32.1,67.3))) * 2478.5);
    diffuseColor.rgb *= .52 + .48 * ice;
    totalEmissiveRadiance += (scatter + .057*ice) * diffuseColor.rgb * 1.93;
  `,
  )
  const obsidian = crystal(
    new T.MeshPhysicalMaterial({
      color: 0x1b1a1b,
      metalness: 0.51,
      roughness: 0.21,
      clearcoat: 0.74,
      clearcoatRoughness: 0.19,
    }),
    `
    float h = stone.y + .11 * stone.x;
    float strip = smoothstep(.135, .196, h) * (1.-smoothstep(.26,.31,h));
    float mask = smoothstep(-.28,-.23,stone.x) * (1.-smoothstep(.02,.126,stone.x));
    float rim = smoothstep(.315,.36,length(stone.xy)) * (1.-smoothstep(.36,.39,length(stone.xy)));
    totalEmissiveRadiance += vec3(.92,.95,1.) * (strip * mask *
      (.11 + 1.35*smoothstep(.005,.019,abs(stone.x+.135))) + .061*rim);
  `,
  )
  const materials = [diamond, frost, metal(0xfffaf5, 0.41, 0.194), obsidian, metal(0xe3e1df, 0.79, 0.12)]
  for (const i of [0, 2, 4]) materials[i].vertexColors = true
  const hot = crystal(
    new T.MeshPhysicalMaterial({
      color: 0x460500,
      roughness: 0.144,
      metalness: 0.6,
      clearcoat: 0.62,
      clearcoatRoughness: 0.17,
    }),
    cushion +
      `
    float streak = 1.-smoothstep(.003,.024,abs(stone.y-.307));
    float spark = streak * (1.-smoothstep(.17,.28,abs(stone.x)));
    totalEmissiveRadiance += vec3(.16,.0002,0.) + vec3(1.88,.081,.0002) * pow(below,3.2)
      + vec3(.52,.014,0.) * shoulder + vec3(.7,.064,.002)*bevel*below
      + vec3(1.,.44,.25)*.64*spark;
  `,
  )
  const outline = new RoundedBoxGeometry(0.964, 0.966, 0.14, 5, 0.12)
  const rim = lit(0xbfbfc2)
  const inset = new RoundedBoxGeometry(0.903, 0.905, 0.135, 3, 0.11)
  const tiles = Array.from({ length: 36 }, (_, i) => {
    const x = (i % 6) - 2.5,
      y = 2.5 - Math.floor(i / 6)
    const gem = mesh(scene, shapes[0], materials[0], x, y, 0.27)
    const border = mesh(scene, outline, rim, x, y, -0.135)
    const center = mesh(scene, inset, m.rubber, x, y, -0.11)
    const aura = glow(scene, x, y, 0.097, 1.72, 1.72, 0xff3900)
    return { gem, border, center, aura, x, y }
  })
  const plane = mesh(scene, new T.PlaneGeometry(6, 6), new T.ShadowMaterial({ opacity: 0.72 }), 0, 0, -0.04)
  plane.castShadow = false
  function draw({ cells, hits = [], selected, cursor, swap, fall, progress = 1 }, aspect, dark) {
    frost.color.setHex(dark ? 0x68686b : 0xd4d4d5)
    diamond.envMapIntensity = dark ? 0.74 : 1.04
    obsidian.envMapIntensity = dark ? 0.46 : 0.61
    materials[2].metalness = dark ? 0.73 : 0.34
    tiles.forEach(({ gem, border, center, aura, x, y }, i) => {
      const type = cells[i],
        match = hits.includes(i)
      const pick = i === selected,
        focus = i === cursor
      border.visible = center.visible = pick || focus || match
      border.material = pick || match ? m.lamp : rim
      aura.visible = pick || match
      aura.material.opacity = match ? 0.78 : 0.52
      gem.geometry = shapes[type]
      gem.material = match ? hot : materials[type]
      let dx = 0,
        dy = 0,
        z = type === 3 ? 0.364 : 0.18
      if (swap?.includes(i)) {
        const other = swap[0] === i ? swap[1] : swap[0]
        const amt = 1 - T.MathUtils.smoothstep(progress, 0, 1)
        dx = (tiles[other].x - x) * amt
        dy = (tiles[other].y - y) * amt
        z += (swap[0] === i ? 0.57 : -0.07) * Math.sin(progress * Math.PI)
      }
      if (fall) dy = fall[i] * ((1 - progress) ** 2 - 0.085 * Math.sin(progress * Math.PI))
      gem.position.set(x + dx, y + dy, z + (pick ? 0.15 : 0))
      gem.rotation.set(pick ? -0.15 : -0.054, (dx + dy) * 0.14 + (pick ? 0.11 : 0), 0)
      gem.scale.setScalar(match ? 1.025 : pick ? 1.09 : 1)
      gem.visible = gem.position.y < 3.01
    })
  }
  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect()
    const x = ((clientX - rect.left) / rect.width) * camera.right * 2 + camera.left + 3
    const y = ((clientY - rect.top) / rect.height) * camera.top * 2 - camera.top + 3
    return x < 0 || x >= 6 || y < 0 || y >= 6 ? -1 : Math.floor(x) + 6 * Math.floor(y)
  }
  return { draw, pick }
}
