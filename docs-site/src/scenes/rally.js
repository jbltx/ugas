import * as T from 'three'
import { roadFrame, roadHeading } from '../drive.js'
import { tireEffects } from './tire-effects.js'
import { rallyPose } from './motion.js'
import { asset } from './assets.js'
import { wetRoad, grooveShader } from './reflection.js'
import { box, contact, glow, group, mesh, metal, oval, rod } from './kit.js'

// The wheel meshes are separate rigid parts. Each local origin is the axle
// centre and its height above the road is the measured rolling radius.
function coupe(scene, car, wheels) {
  scene.add(car)
  const body = car.getObjectByName('Body')
  const lamps = []
  const reflections = []
  for (const side of [-1, 1]) {
    lamps.push(glow(body, side * 0.596, 0.797, 2.074, 0.755, 0.258, 0xff3a09))
    lamps.push(glow(body, side * 0.596, 0.806, 2.083, 0.375, 0.103, 0xffc76f))
    reflections.push(glow(car, side * 0.61, 0.034, 2.49, 0.285, 0.54, 0xff380f))
    contact(car, side * 0.912, 0.022, 1.346, 0.922, 1.372)
  }
  contact(car, 0, 0.018, 0.28, 4.29, 8.47)
  contact(car, 0, 0.029, 1.25, 3.74, 2.98)
  return ({ lane, distance, mud, braking, speed }, { yaw, skid, steer, pitch, roll }, night) => {
    car.position.x = lane
    car.rotation.y = -yaw
    body.position.y = (mud ? 0.012 : 0.004) * Math.sin(distance * 2.01)
    body.rotation.z = roll
    body.rotation.x = pitch + 0.002 * Math.sin(distance * 0.929)
    for (const wheel of wheels) {
      wheel.rotation.set(-distance / wheel.position.y, wheel.position.z < 0 ? steer : 0, 0, 'YXZ')
    }
    for (const lamp of lamps) lamp.material.opacity = braking ? 1.65 : (night ? 1.04 : 0.58) + skid * 0.3
    for (const lamp of reflections) lamp.material.opacity = night ? (braking ? 1 : 0.62) : 0.085
  }
}

// Repeat the same rigid pieces along the bend in both the main view and the
// wet road reflection. Light halos remain camera-facing sprites.
function roadside(scene, m) {
  const segments = []
  const batches = []
  const world = new T.Matrix4()
  for (const side of [-1, 1]) {
    const rails = Array.from({ length: 24 }, (_, i) => {
      const rail = group(scene)
      segments.push({ rail, side, i })
      return rail
    })
    function repeat(every, assemble) {
      const template = new T.Group()
      assemble(template)
      const anchors = rails.filter((_, i) => i % every === 0)
      for (const part of template.children) {
        if (part.isSprite) {
          for (const anchor of anchors) anchor.add(part.clone())
          continue
        }
        const batch = new T.InstancedMesh(part.geometry, part.material, anchors.length)
        batch.frustumCulled = false
        batch.castShadow = part.castShadow
        batch.receiveShadow = part.receiveShadow
        batch.instanceMatrix.setUsage(T.DynamicDrawUsage)
        scene.add(batch)
        part.updateMatrix()
        batches.push({ batch, anchors, local: part.matrix })
      }
    }
    repeat(1, (rail) => {
      box(rail, m.steel, 0, 0.535, 0, 0.195, 0.21, 4.17)
      box(rail, m.graphite, 0, 0.537, 0, 0.21, 0.052, 4.17)
      box(rail, m.panel, 0, 0.305, 0, 0.139, 0.61, 0.136)
    })
    repeat(2, (rail) => {
      rod(rail, m.panel, [0, 0.53, 0], [0, 1.78, 0], 0.036)
      box(rail, m.lamp, 0, 1.555, 0, 0.113, 0.478, 0.116)
      glow(rail, 0, 1.61, 0.11, 0.67, 1.48, 0xff5120, 0.9)
      glow(rail, 0, 1.71, 0.13, 0.28, 0.28, 0xfffbf5, 1.3)
    })
    repeat(6, (rail) => {
      rod(rail, m.graphite, [0, 0, 0], [0, 3.9, 0], 0.058)
      rod(rail, m.graphite, [0, 3.9, 0], [-side * 0.93, 4.16, 0], 0.052)
      oval(rail, m.white, -side * 0.936, 4.108, 0, 0.179, 0.053, 0.085)
      glow(rail, -side * 0.936, 4.05, 0.01, 1.85, 1.44, 0xfff7f4, 0.49)
    })
  }
  return (point, distance) => {
    for (const { rail, side, i } of segments) {
      const ahead = ((i * 4 + 96 - (distance % 96)) % 96) - 8
      const { x, z, angle } = point(ahead, side * 7)
      rail.position.set(x, 0, z)
      rail.rotation.y = -angle
      rail.updateMatrix()
    }
    for (const { batch, anchors, local } of batches) {
      anchors.forEach((anchor, i) => batch.setMatrixAt(i, world.multiplyMatrices(anchor.matrix, local)))
      batch.instanceMatrix.needsUpdate = true
    }
  }
}

async function road(scene, m, reflect) {
  const loader = new T.TextureLoader()
  const maps = await Promise.all(
    ['slush', 'pavement', 'grit'].map((f) => loader.loadAsync('assets/scenes/' + f + '.webp')),
  )
  for (const tex of maps) {
    tex.wrapS = tex.wrapT = T.RepeatWrapping
    tex.anisotropy = 4
    tex.repeat.set(1, 6)
  }
  const surfaces = maps.slice(0, 2).map(
    (map, i) =>
      new T.MeshStandardMaterial({
        map,
        metalness: 0.28,
        roughness: i ? 0.272 : 0.46,
        bumpMap: maps[2],
        bumpScale: i ? 0.021 : 0.063,
        roughnessMap: maps[2],
      }),
  )
  for (const surface of surfaces) {
    surface.onBeforeCompile = (shader) => {
      shader.fragmentShader =
        grooveShader +
        shader.fragmentShader.replace(
          '#include <map_fragment>',
          `
        #include <map_fragment>
        // Parallel pairs of tire grooves with irregular broken shoulders.
        float grit = texture2D(map,vMapUv * vec2(1.85, 1.)).r;
        float edge = grooveDistance(vMapUv, grit - .5);
        float tread = smoothstep(.095,.35,edge + (sampledDiffuseColor.r - .5) * .18);
        diffuseColor.rgb *= .41 + .59*tread;
      `,
        )
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `
        #include <roughnessmap_fragment>
        roughnessFactor *= .47 + .53*tread;
        `,
      )
    }
  }
  const verge = metal(0xe3e4e6, 0.09, 0.77)
  verge.map = maps[0]
  verge.bumpMap = maps[2]
  verge.bumpScale = 0.24
  const strips = []
  function strip(x, y, width, mat, columns = 1) {
    const geo = new T.PlaneGeometry(width, 96, columns, 96)
    geo.rotateX(-Math.PI / 2)
    const part = mesh(scene, geo, mat, x, y, -40)
    part.castShadow = false
    part.frustumCulled = false
    strips.push(part)
    return part
  }
  const track = strip(0, 0, 14, surfaces[0])
  for (const s of [-1, 1]) {
    strip(6.69 * s, 0.009, 0.078, m.panel)
    strip(s * 25.5, -0.022, 37, verge, 18)
  }
  const moveRails = roadside(scene, m)
  const reflection = reflect ? wetRoad(scene, maps[2]) : null
  function update({ distance, mud }, dark, quality) {
    const point = roadFrame(distance)
    reflection?.(distance, point, (dark ? 0.825 : 0.31) * (mud ? 0.76 : 1), dark, quality.reflection)
    track.material = surfaces[mud ? 0 : 1]
    for (const tex of maps) tex.offset.y = (distance / 16) % 1
    track.material.color.setHex(dark ? 0x222124 : mud ? 0x858386 : 0x535155)
    verge.color.setHex(dark ? 0x19191c : 0xe2e5e9)
    for (const obj of strips) {
      const p = obj.geometry.attributes.position
      const { width, widthSegments } = obj.geometry.parameters
      const stride = widthSegments + 1
      for (let i = 0; i < p.count; i++) {
        const edge = obj.position.x + ((i % stride) / widthSegments - 0.5) * width
        const ahead = 88 - Math.floor(i / stride)
        const { x, z } = point(ahead, edge)
        if (obj.material === verge) {
          // Anchor the snow banks in road coordinates so they pass the car.
          const at = distance + ahead
          const hill = Math.sin(0.086 * at + edge * 0.15) + 0.44 * Math.cos(0.32 * at - edge)
          const noise = 0.14 * Math.sin(at * 1.78 + 2.8 * edge)
          p.setY(i, Math.min(1, (Math.abs(edge) - 7) / 14) * (2.1 + hill + noise))
        }
        p.setX(i, x - obj.position.x)
        p.setZ(i, z - obj.position.z)
      }
      p.needsUpdate = true
      if (obj.material === verge) obj.geometry.computeVertexNormals()
    }
    moveRails(point, distance)
    return point
  }
  return { update, grit: maps[2] }
}

export async function build(scene, camera, m, canvas, renderer) {
  const [roadView, model] = await Promise.all([
    road(scene, m, renderer.extensions.has('EXT_color_buffer_float')),
    asset('coupe', m),
  ])
  const wheels = ['FrontL', 'FrontR', 'RearL', 'RearR'].map((name) => model.getObjectByName(name))
  const car = coupe(scene, model, wheels)
  const effects = tireEffects(
    scene,
    wheels.map((w) => w.position),
    roadView.grit,
    m.noire,
  )
  scene.fog = new T.FogExp2(0xe5e8ec, 0.031)
  function draw(state, aspect, dark, quality) {
    const { distance, lane } = state
    const pose = rallyPose(state)
    const { eyeX, eyeY, eyeZ, lead, fov } = pose
    scene.fog.color.setHex(dark ? 0x101012 : 0xd9dbe2)
    const zoom = Math.max(1, 1.5 / aspect)
    camera.position.set(eyeX, eyeY, eyeZ * zoom)
    camera.lookAt(lane + lead, 0.99, -1.18)
    camera.fov = fov
    camera.updateProjectionMatrix()
    // Align the panorama with the horizon. Its parallax tracks road heading
    // and the camera, including during countersteer when the car faces away.
    const pitch = (eyeY - 0.99) / (eyeZ * zoom + 1.18)
    const horizon = 0.5 - (0.5 * pitch) / Math.tan(T.MathUtils.degToRad(fov / 2))
    const pan = roadHeading(distance) + Math.atan2(lane + lead - eyeX, eyeZ + 1.18)
    scene.background.repeat.set(0.76, 1 / (horizon + 0.043))
    scene.background.offset.set(0.12 + 0.12 * Math.tanh(2.4 * pan), 1 - scene.background.repeat.y)
    car(state, pose, dark)
    effects(state, roadView.update(state, dark, quality))
  }
  return { draw }
}
