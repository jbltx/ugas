import * as T from 'three'
import { contact, glow, group, mesh, model, motions } from './materials.js'

const names = ['pilgrim', 'guardian-rig', 'oracle-rig', 'sentinel-rig']

// All four Uthana rigs share joint names but have different bind poses.
// Convert each local rotation through the two bind orientations. Preserve
// the target skeleton's limb lengths and scale the hip travel to its legs.
function retarget(clip, from, to) {
  const result = clip.clone()
  from.updateMatrixWorld(true)
  to.updateMatrixWorld(true)
  const world = (o) => o.getWorldQuaternion(new T.Quaternion())
  for (const track of result.tracks) {
    const [name, type] = track.name.split('.')
    const a = from.getObjectByName(name),
      b = to.getObjectByName(name)
    if (type === 'position') {
      const length = (root) =>
        ['RightUpLeg', 'RightLeg', 'RightFoot'].reduce(
          (s, n) => s + root.getObjectByName('mixamorig' + n).position.length(),
          0,
        )
      const scale = length(to) / length(from)
      for (let i = 0; i < track.values.length; i++) track.values[i] *= scale
    } else {
      const before = world(b.parent).invert().multiply(world(a.parent))
      const after = world(a).invert().multiply(world(b))
      const q = new T.Quaternion()
      for (let i = 0; i < track.values.length; i += 4) {
        q.fromArray(track.values, i).premultiply(before).multiply(after).normalize().toArray(track.values, i)
      }
    }
  }
  return result
}

export function actor(scene, art, id, height, index) {
  const avatar = art[id]
  const root = group(scene)
  const figure = group(root)
  figure.add(avatar)
  avatar.traverse((m) => {
    if (m.isMesh) {
      m.castShadow = true
      m.receiveShadow = true
      m.frustumCulled = false
    }
  })
  const clips = {}
  const mixer = new T.AnimationMixer(avatar)
  for (const motion of motions) {
    if (index && motion === 'heal') continue
    const source = art[motion]
    const clip = index ? retarget(source, art.pilgrim, avatar) : source
    clips[motion] = mixer.clipAction(clip)
  }
  const shade = contact(root, 0, 0.018, 0, height * 1.04, height * 0.69)
  const idle = clips.idle
  idle.play()
  mixer.setTime(0)
  avatar.updateMatrixWorld(true)
  const box = new T.Box3().setFromObject(avatar, true)
  const scale = height / (box.max.y - box.min.y)
  figure.scale.setScalar(scale)
  avatar.position.y = -box.min.y
  mixer.stopAllAction()
  const crystal = index === 2 ? glow(figure, 0xaa5bff, 1.3, 0.56, 0, 1.15, 0.46) : null
  const hand = avatar.getObjectByName('mixamorigRightHand')
  const blade = index === 0 ? model(art, 'brand', figure, 1.31) : null
  const head = avatar.getObjectByName('mixamorigHead')
  const spine = avatar.getObjectByName('mixamorigSpine2')
  if (!index) {
    const visor = mesh(
      head,
      new T.OctahedronGeometry(1),
      new T.MeshBasicMaterial({ color: 0xff962e, toneMapped: false }),
      0,
      0.16,
      11.5,
    )
    visor.scale.set(5.1, 0.69, 1.45)
    glow(head, 0xff4d0a, 15, 0.48, 0, 0.45, 13)
  }
  const tip = new T.Vector3()
  const axis = new T.Vector3(0, 1, 0)
  const direction = new T.Vector3()
  const headRotation = head.quaternion.clone(),
    spineRotation = spine.quaternion.clone()
  const skin = avatar.getObjectByProperty('isSkinnedMesh', true)
  const pt = new T.Vector3(),
    local = new T.Matrix4()
  const vertexCount = skin.geometry.attributes.position.count
  const floorOffset = avatar.position.y
  let active
  function pose(motion, time, armed) {
    head.quaternion.copy(headRotation)
    spine.quaternion.copy(spineRotation)
    avatar.position.y = floorOffset
    const action = clips[motion]
    if (action !== active) {
      mixer.stopAllAction()
      active = action
      action.reset().play()
      if (motion !== 'idle' && motion !== 'run') idle.reset().play()
    }
    const dur = action.getClip().duration
    const phase = motion === 'run' ? (time * 1.5) % 1 : (time / dur) % 1
    const sample = motion === 'run' ? (39 + phase * 20) / 30 : phase * dur
    const easing = T.MathUtils.smoothstep
    const blend =
      motion === 'idle' || motion === 'run' ? 1 : easing(phase, 0, 0.11) * (1 - easing(phase, 0.86, 1))
    if (action !== idle) idle.setEffectiveWeight(1 - blend)
    action.setEffectiveWeight(blend)
    mixer.setTime(sample)
    // Raise the gaze into the playable plane. Apply the correction to
    // the sampled pose, never cumulatively over adjacent render frames.
    headRotation.copy(head.quaternion)
    spineRotation.copy(spine.quaternion)
    if (motion === 'fall') {
      // Once the knees buckle, the first contact can be any part of the
      // silhouette, including the taller crown on the Sentinel.
      root.updateMatrixWorld(true)
      local.copy(avatar.matrixWorld).invert().multiply(skin.matrixWorld)
      let min = Infinity
      for (let i = 0; i < vertexCount; i += 7) {
        skin.getVertexPosition(i, pt).applyMatrix4(local)
        min = Math.min(min, pt.y)
      }
      avatar.position.y = -min
    } else {
      head.rotateX(motion === 'idle' ? -0.3 : -0.13)
      if (motion === 'idle') spine.rotateX(-0.115)
    }
    if (crystal) {
      figure.position.y = 0.14 + 0.055 * Math.sin(time * 2.1)
      crystal.material.opacity = 0.55 + 0.23 * Math.sin(time * 4.2)
    }
    if (blade) {
      blade.visible = armed
      if (armed) {
        figure.worldToLocal(hand.localToWorld(tip.set(6.7, 10, 1)))
        const raise = motion === 'strike' ? easing(tip.y, 1.05, 1.65) : 0
        direction.set(-0.46 + tip.x * 0.55, -0.48 + raise * 1.44, 0.74 - raise * 0.43).normalize()
        blade.quaternion.setFromUnitVectors(axis, direction)
        blade.position.copy(tip).addScaledVector(direction, -0.115)
      }
    }
    shade.material.opacity = motion === 'run' ? 0.56 : 0.86
    return phase
  }
  return { root, pose, height }
}
export const actors = ['wanderer', 'guardian', 'oracle', 'sentinel']
export const relics = ['brand', 'elixir', 'coffer', 'beacon']
export function company(scene, art) {
  const cast = names.map((name, i) => actor(scene, art, name, [2.06, 2.18, 1.94, 2.67][i], i))
  const treasures = relics.map((id, i) => {
    const root = group(scene)
    const obj = model(art, id, root, [2.15, 1.27, 1.15, 2.52][i])
    const shade = contact(root, 0, 0.03, 0, 2.4, 1.7)
    return { root, obj, shade }
  })
  const arrange = (g, x, y, z, ry, scale = 1) => {
    g.visible = true
    g.position.set(x, y, z)
    g.rotation.y = ry
    g.scale.setScalar(scale)
  }
  return (mode, subject, action, time) => {
    for (const c of [...cast, ...treasures]) c.root.visible = false
    const focus = new T.Vector3()
    let phase = 0,
      spell
    if (mode === 'world') {
      focus.y = 2.6
      if (subject === 'awake') {
        const layout = [
          [0, 0.2, 0, 0.18],
          [-4.15, 0, -0.67, 1.46],
          [4.23, 0, 1.4, -1.63],
          [1.4, 0.24, -3.89, -0.37],
        ]
        cast.forEach(({ root, pose }, i) => {
          arrange(root, ...layout[i])
          pose('idle', time * (1 + i * 0.07) + i * 0.92, i === 0)
        })
        const items = [
          [-2.85, 0, 2.74, 0.74, 0.67],
          [2.38, 0, 3.03, -0.8, 0.44],
        ]
        items.forEach((params, i) => {
          const { root, obj } = treasures[2 - i]
          arrange(root, ...params)
          obj.position.y = 0
          obj.rotation.y = 0
        })
      }
    } else if (mode === 'relics') {
      const i = relics.indexOf(subject),
        { root, obj } = treasures[i]
      arrange(root, 0, 0.21, 0, 0.15)
      obj.rotation.y = time * 0.4
      obj.position.y = i < 2 ? 0.34 + 0.056 * Math.sin(time * 2) : 0
      focus.y = [1.41, 1.08, 0.79, 1.39][i]
    } else {
      const i = mode === 'enemies' ? actors.indexOf(subject) : 0
      const { root, pose, height } = cast[i]
      const motion = mode === 'magic' ? subject : action
      const run = motion === 'run'
      const yaw = run ? time * 1.63 : 0.13
      const x = run ? -2 * Math.cos(yaw) : 0,
        z = run ? 2 * Math.sin(yaw) : 0
      arrange(root, x, 0.2, z, yaw)
      phase = pose(motion, time, i === 0 && (motion === 'strike' || motion === 'idle'))
      focus.set(x, 0.17 + height * 0.43, z)
      if (mode === 'magic') spell = subject
      else if (motion === 'cast' || motion === 'strike') spell = motion
    }
    return { focus, spell, phase }
  }
}
