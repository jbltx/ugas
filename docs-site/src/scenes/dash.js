import * as T from 'three'
import { dashPose } from './motion.js'
import { asset } from './assets.js'
import { contact, floor, glow, group, mesh, metal, particles, sat, tau } from './kit.js'

function ribbon(root, width, length, offset) {
  const geo = new T.PlaneGeometry(1, 1, 56, 5)
  const mat = metal(0xe92503, 0.09, 0.44)
  mat.side = T.DoubleSide
  mat.emissive.setHex(0x590700)
  const scarf = mesh(root, geo, mat)
  scarf.frustumCulled = false
  const p = geo.attributes.position
  return (time, drive) => {
    for (let i = 0; i < p.count; i++) {
      const u = (i % 57) / 56,
        v = Math.floor(i / 57) / 5 - 0.5
      const phase = u * 12 - time * 8 + offset
      const wind = T.MathUtils.smoothstep(drive, 0, 1)
      const fold = width * v * (1 - u ** 5)
      p.setXYZ(
        i,
        -length * u * (0.41 + wind * 0.59),
        0.17 * T.MathUtils.smoothstep(u, 0, 0.143) +
          (0.25 * wind - 1.48 * (1 - wind)) * u ** 1.33 +
          Math.sin(phase) * 0.181 * Math.sin(Math.PI * u * 0.93) +
          fold * (0.68 + 0.32 * Math.sin(phase + 2)),
        0.03 + Math.sin(phase) * u * 0.12 + fold * Math.cos(phase) + 0.043 * Math.sin(v * 14 + phase),
      )
    }
    p.needsUpdate = true
    geo.computeVertexNormals()
  }
}

// Sample the outline of each boot in the bind pose. The lowest deformed
// vertex changes as the toe rolls off and the heel returns to the runway.
function shoeHeight(model) {
  const skin = model.getObjectByProperty('isSkinnedMesh', true)
  const points = skin.geometry.attributes.position
  const samples = new Set()
  for (const side of [-1, 1]) {
    // Include the inside and outside edges as the ankle rolls on landing.
    for (const x of [-0.65, -0.23, 0, 0.23, 0.65])
      for (let j = 0; j < 24; j++) {
        const angle = (tau * j) / 24
        const y = Math.sin(angle),
          z = Math.cos(angle)
        let best = -Infinity,
          index
        for (let i = 0; i < points.count; i++) {
          if (points.getX(i) * side < 0 || points.getY(i) > 0.177) continue
          const distance = points.getX(i) * x + points.getY(i) * y + points.getZ(i) * z
          if (distance > best) {
            best = distance
            index = i
          }
        }
        samples.add(index)
      }
  }
  const p = new T.Vector3()
  return () => {
    model.updateMatrixWorld(true)
    let height = Infinity
    for (const i of samples) {
      skin.getVertexPosition(i, p)
      height = Math.min(height, p.y)
    }
    return model.position.y + model.scale.y * height
  }
}

// The rig ends at the wrists. Form each fist from the bind-pose glove by
// curling the fingertips toward its palm, then blend it on the forward swing.
function gloves(model) {
  const skin = model.getObjectByProperty('isSkinnedMesh', true)
  const geo = skin.geometry
  const local = (name) => skin.worldToLocal(model.getObjectByName(name).getWorldPosition(new T.Vector3()))
  const point = new T.Vector3()
  geo.morphAttributes.position = ['Left', 'Right'].map((side) => {
    const wrist = local(side + 'Hand')
    const along = local(side + 'Hand_End')
      .sub(wrist)
      .normalize()
    const inward = new T.Vector3(-Math.sign(wrist.x), 0, 0)
    inward.addScaledVector(along, -inward.dot(along)).normalize()
    const closed = geo.attributes.position.clone()
    for (let i = 0; i < closed.count; i++) {
      point.fromBufferAttribute(closed, i).sub(wrist)
      if (point.lengthSq() > 0.052) continue
      const reach = point.dot(along) - 0.053
      if (reach <= 0) continue
      const radius = 0.026
      const angle = Math.min(reach / radius, 3.55)
      const depth = radius - point.dot(inward)
      point.addScaledVector(along, depth * Math.sin(angle) - reach)
      point.addScaledVector(inward, depth * (1 - Math.cos(angle))).add(wrist)
      closed.setXYZ(i, point.x, point.y, point.z)
    }
    return closed
  })
  skin.updateMorphTargets()
  return skin.morphTargetInfluences
}

function runner(root, model) {
  const actor = group(root)
  actor.add(model)
  model.scale.setScalar(1.85)
  model.rotation.y = 0.43
  const [clip] = model.animations
  const mixer = new T.AnimationMixer(model)
  const action = mixer.clipAction(clip)
  action.setLoop(T.LoopOnce, 1)
  action.clampWhenFinished = true
  action.play()
  const hips = model.getObjectByName('Hips')
  const neck = model.getObjectByName('neck')
  const height = shoeHeight(model)
  const fists = gloves(model)
  const collar = group(actor)
  const silk = ribbon(collar, 0.46, 5.27, 0.83)
  const tail = ribbon(collar, 0.159, 5.54, 0.47)
  const fringe = ribbon(collar, 0.077, 5.39, -0.26)
  const shade = contact(actor, 0, 0.013, 0, 3.4, 1.1)
  return (t, { sample, x, drive, lift }) => {
    // Sample all 28 joint rotations together. Separate the clip's forward
    // travel from the path so every viewport reaches the eye on the hit tick.
    mixer.setTime(Math.min(clip.duration - 0.001, sample))
    actor.position.x = x
    model.position
      .copy(hips.position)
      .setY(0)
      .multiply(model.scale)
      .applyQuaternion(model.quaternion)
      .negate()
    fists[0] = fists[1] = 0.25 + 0.75 * drive
    // Allow five millimetres for vertices between the sampled support planes.
    model.position.y = lift + 0.005 - height()
    actor.worldToLocal(neck.getWorldPosition(collar.position))
    collar.position.x -= 0.09
    collar.position.y += 0.02
    silk(t, drive)
    tail(t, drive)
    fringe(t, drive)
    shade.material.opacity = 0.87 - lift * 0.55
  }
}

function trainingDrone(root, model) {
  const g = group(root)
  model.scale.setScalar(1.34)
  model.rotation.y = -0.695
  model.position.x = 0.102
  g.add(model)
  glow(g, -0.282, 0.008, 0.439, 0.68, 0.61, 0xff4009, 0.88)
  glow(g, -0.282, 0.008, 0.448, 0.145, 0.145, 0xffb044, 0.53)
  glow(g, 0, -0.49, 0, 0.13, 0.47)
  return g
}

// A successful clear breaks the shell, sends a ring across the stage and
// leaves a readable result over the spot where the eye was. A hit that leaves
// Health never displays the knockout badge, including after rewinding.
function knockout(root) {
  const art = document.createElement('canvas')
  art.width = 512
  art.height = 224
  const ctx = art.getContext('2d')
  ctx.transform(1, -0.065, -0.19, 1, 43, 30)
  ctx.fillStyle = '#16171c'
  ctx.fillRect(22, 11, 406, 177)
  ctx.fillStyle = '#ff5120'
  ctx.fillRect(39, 0, 395, 161)
  ctx.fillRect(0, 27, 32, 13)
  ctx.fillRect(13, 54, 19, 13)
  ctx.fillRect(411, 167, 49, 10)
  ctx.fillStyle = '#fff'
  ctx.font = '1000 143px "Arial Black", sans-serif'
  ctx.textAlign = 'center'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 12
  ctx.strokeStyle = '#16171c'
  ctx.strokeText('K.O.', 237, 132, 365)
  ctx.fillText('K.O.', 237, 132, 365)
  const map = new T.CanvasTexture(art)
  map.colorSpace = T.SRGBColorSpace
  const badge = new T.Sprite(
    new T.SpriteMaterial({ map, toneMapped: false, depthTest: false, depthWrite: false }),
  )
  badge.renderOrder = 5
  root.add(badge)
  const rings = [0xff5120, 0xfff6eb].map((color, i) =>
    mesh(
      root,
      new T.RingGeometry(i ? 0.984 : 0.96, 1, 80),
      new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, toneMapped: false }),
    ),
  )
  return (hit, target, y, defeated) => {
    rings.forEach((ring, i) => {
      const u = (hit - 0.032 * i) / 0.35
      ring.visible = defeated && u >= 0 && u < 1
      if (!ring.visible) return
      ring.position.set(target, y, 0.7)
      ring.scale.setScalar(0.32 + 1.42 * (1 - (1 - u) ** 2))
      ring.material.opacity = (1 - u) ** 1.5
    })
    badge.visible = defeated && hit > 0.15
    if (!badge.visible) return
    const u = sat((hit - 0.15) / 0.15)
    const size = (u + 0.26 * Math.sin(u * Math.PI)) * (1.92 - 0.34 * sat((hit - 0.4) / 0.42))
    badge.position.set(target, y + 1.06 + 0.3 * (1 - (1 - sat(hit / 0.52)) ** 2), 1.1)
    badge.scale.set(size, (size * art.height) / art.width, 1)
  }
}

export async function build(scene, camera, m) {
  const [android, eye] = await Promise.all([asset('athlete', m), asset('eyebot', m)])
  camera.position.set(0, 1.43, 14)
  camera.lookAt(0, 0, 0)
  const root = group(scene, 0, -1.786, 0)
  const animateDash = runner(root, android),
    drone = trainingDrone(root, eye)
  const shade = contact(root, 0, 0.016, 0, 1.42, 0.92, 0.51)
  floor(root, 0, 22)
  const sparks = particles(root, 115, 0xff632a, 5, 0.95)
  const snow = particles(root, 660, 0xffffff, 4, 0.94)
  const wake = particles(root, 135, 0xff7034, 3, 0.84)
  const jet = glow(root, 0, 0.11, 0, 2.1, 0.16, 0xff5120)
  const finish = knockout(root)
  const flash = glow(root, 0, 1.29, 0.49, 3, 2)
  const shell = new T.OctahedronGeometry(1)
  const fragments = Array.from({ length: 18 }, (_, i) => mesh(root, shell, i % 3 ? m.steel : m.lamp))
  const streaks = Array.from({ length: 9 }, (_, i) =>
    glow(root, 0, 0.9 + i * 0.146, -0.27, 3 + (i % 4), 0.031 + (i % 3) * 0.016),
  )
  function draw({ t, health }, aspect, dark) {
    const pose = dashPose(t, aspect)
    const { x, target, hit, cameraX, drive, eyeY } = pose
    scene.background.offset.x = (1 - scene.background.repeat.x) * 0.5 + cameraX / 30
    animateDash(t, pose)
    const recoil = health ? Math.sin(Math.PI * sat(hit / 0.56)) : sat(hit / 0.14)
    // A surviving eyebot arcs behind the dash and recovers clear of the boots.
    const retreat = health ? T.MathUtils.smoothstep(hit, 0.09, 0.53) : 0
    drone.position.set(
      target + 0.49 * recoil - 0.89 * retreat,
      eyeY + 0.041 * Math.sin(t * 10) + (health ? 0.98 : 0.42) * recoil,
      health ? -0.72 * recoil : 0,
    )
    drone.rotation.z = Math.cos(t * 6) * 0.063 - recoil * 0.82
    drone.scale.setScalar(health ? 1 : 1 - sat(hit / 0.145))
    drone.visible = drone.scale.x > 0
    shade.position.x = drone.position.x
    shade.visible = drone.scale.x > 0
    finish(hit, target, eyeY, health === 0)
    flash.position.set(target - 0.3, eyeY, 0.49)
    flash.material.opacity = hit < 0 ? 0 : (health ? 1.16 : 2.35) * (1 - sat(hit / 0.282))
    fragments.forEach((piece, i) => {
      const u = sat((hit - 0.042) / (0.34 + (i % 5) * 0.046))
      piece.visible = !health && u > 0 && u < 1
      if (!piece.visible) return
      const r = 0.13 + 2.45 * (1 - (1 - u) ** 2)
      const size = 0.092 * (1 - u ** 2)
      piece.scale.set(size, size * 0.53, size * 1.56)
      piece.rotation.set(i + u * 7, i * 8 - u * 10, u * 5)
      piece.position.set(
        target + Math.cos(i * 17) * r + 0.45 * u,
        Math.max(size, eyeY + Math.sin(i * 17) * r * 0.8 - u * u * 1.86),
        Math.sin(i * 21) * r * 0.71,
      )
    })
    const trail = drive
    streaks.forEach((s, i) => {
      s.position.x = x - 2.6 + 0.68 * Math.sin(3 * i + 12 * t)
      s.material.opacity = trail * (i % 3 === 0 ? 0.91 : 0.37)
    })
    sparks(hit > 0 && hit < 0.56, (p, i) => {
      const r = hit * (1 + (i % 14)) * 0.65
      p.setXYZ(
        i,
        target + r * Math.cos(i * 23),
        eyeY + r * Math.sin(i * 23) - hit * hit * 6,
        Math.cos(i * 4) * r,
      )
    })
    snow(!dark && trail > 0.1, (p, i) => {
      const u = (i * 0.618034 + 1.6 * t) % 1
      p.setXYZ(
        i,
        x - 1.4 - u * (3.6 + 0.64 * Math.sin(i * 9)),
        0.027 + u * (1 - u) * (1 + Math.sin(i * 17.46)) * 1.69,
        ((i % 13) - 6) * 0.16,
      )
    })
    jet.position.x = x - 1.48
    jet.material.opacity = (dark ? 0.92 : 0.59) * trail
    wake(trail > 0.1, (p, i) => {
      const u = (i * 0.381966 + t * 1.95) % 1
      p.setXYZ(
        i,
        x - 1.42 - u * 3.94,
        0.065 + u * (0.7 + Math.sin(i * 19.91) * 0.69),
        0.26 * Math.cos(i * 13),
      )
    })
    const kick = Math.sin(sat(hit / 0.205) * Math.PI) * (1 - sat(hit / 0.205))
    camera.position.x = cameraX + kick * 0.085
    camera.position.y = 1.43 - kick * 0.05
    shade.material.opacity = dark ? 0.89 : 0.5
  }
  return { draw }
}
