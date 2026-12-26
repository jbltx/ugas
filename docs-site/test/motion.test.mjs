import { driveReplay, driveStep, startDrive, roadFrame, roadHeading } from '../src/drive.js'
import { dashInput, driveInput, gemInput, orderInput } from '../src/inputs.js'
import { field, passReplay } from '../src/scenes/pass-replay.js'
import { contactPatch, tirePath } from '../src/scenes/tire-path.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  convoyPose,
  deliveryPose,
  scouts,
  dashPose,
  dropDistances,
  dashDuration,
  impactTime,
  rallyPose,
} from '../src/scenes/motion.js'
import { cascade, collapse, defense, dash, tires } from '../src/scenarios.js'

test('every visible gem falls from its surviving cell in the worked cascade', () => {
  for (const { hits } of cascade()) {
    const grid = Array.from({ length: 36 }, (_, i) => i)
    collapse(grid, hits, () => -1)
    const drops = dropDistances(hits)
    grid.forEach((origin, i) => {
      const from = i - 6 * drops[i]
      assert.equal(from < 0 ? -1 : from, origin)
    })
  }
})

test('the dash carries the android past the eye and keeps the whole rig in view', () => {
  for (const aspect of [1.9, 2, 2.3, 2.99, 3]) {
    let previous = -Infinity
    for (let frame = 0; frame <= 214; frame++) {
      const { x, target, cameraX, sample, lift } = dashPose(frame / 100, aspect)
      assert.ok(Math.abs(x - cameraX) < aspect * 2.5 - 1.3)
      assert.ok(sample >= previous && lift >= 0)
      if (frame === 92) assert.ok(Math.abs(target - x - 2.18) < 0.001)
      if (frame === 214) assert.ok(x > target + 1)
      previous = sample
    }
  }
})

test('the generated take starts and ends at rest and holds its contact frame for the damage cue', () => {
  const pose = (t) => dashPose(t, 3)
  const contact = pose(impactTime)
  assert.equal(pose(0).sample, 0)
  assert.equal(pose(0).x, pose(0.24).x)
  assert.ok(pose(0.5).x < pose(0).x)
  assert.ok(contact.x - pose(0.7).x > 2.5)
  assert.equal(contact.sample, pose(0.97).sample)
  assert.equal(contact.x, pose(0.97).x)
  assert.ok(contact.lift > 0.3)
  assert.equal(pose(1.43).x, pose(dashDuration).x)
  assert.equal(pose(dashDuration).lift, 0)
  assert.equal(pose(dashDuration).drive, 0)
  assert.ok(pose(dashDuration).sample > 3.7)
})

test('the Iron Pass walker clears both lanes and the defending vehicles for either replay order', () => {
  for (const order of ['train', 'build']) {
    const { ready } = defense(order)
    const end = passReplay(ready).cleared[0]
    for (let frame = 14 * 60; frame < end * 60; frame++) {
      const t = frame / 60
      const walker = convoyPose(t, 0, ready.Build)
      // Half-diagonal clearances include the outer swing of the four feet.
      const clear = (other, radius) => {
        const x = walker.x - other.x,
          z = walker.z - other.z
        assert.ok(Math.hypot(x, z) > 1.09 + radius, order + ' at ' + t)
        // The oblique camera foreshortens road depth by 40%.
        assert.ok(Math.hypot(x, z * 0.6) > 1.02 + radius, 'crowded in camera at ' + t)
      }
      for (const scout of scouts) clear(scout, 0.54)
      if (t >= ready.Train) clear(deliveryPose(t, ready.Train), 0.93)
      for (let i = 1; i < 8; i++) clear(convoyPose(t, i, ready.Build), 0.87)
    }
  }
})

test('the entire arriving vehicle clears the illustrated wall and construction pad', () => {
  for (const order of ['train', 'build']) {
    const { ready } = defense(order)
    for (let frame = 0; frame <= 180; frame++) {
      const { x, z, yaw } = deliveryPose(ready.Train + frame / 60, ready.Train)
      for (const u of [-0.78, 0.78])
        for (const v of [-0.53, 0.53]) {
          const xx = x + u * Math.cos(yaw) + v * Math.sin(yaw)
          const zz = z - u * Math.sin(yaw) + v * Math.cos(yaw)
          // Top edge of the foreground wall on a 700 × 314 copy of the plate.
          const px = 350 + 31.4 * xx
          const py = 157 + 18.84 * zz
          if (px < 251) assert.ok(py + 6 < 0.52 * px + 100)
          assert.ok(Math.hypot(xx + 1.24, zz - 0.84) > 1.7)
        }
    }
  }
})

test('independent pulses mark moving units in the area without changing either commander replay', () => {
  for (const order of ['train', 'build']) {
    const record = defense(order)
    const { ready } = record
    const { pulses, support, cleared } = passReplay(ready)
    assert.equal(pulses[0].start, ready.Build)
    assert.equal(pulses[0].start < 32, order === 'build')
    for (const [i, stream] of support.entries()) {
      assert.ok(stream.length > 1)
      if (i < 2) assert.ok(stream[0].start < 32)
      else assert.ok(stream[0].start >= ready.Train)
    }
    for (const { at, marked } of pulses) {
      assert.ok(marked.length > 1)
      for (let i = 0; i < cleared.length; i++) {
        const { x, z } = convoyPose(at, i, ready.Build)
        const inside = Math.hypot(field.x - x, field.z - z) <= field.radius
        assert.equal(marked.includes(i), inside && at <= cleared[i])
      }
    }
    assert.deepEqual(record, defense(order))
    assert.deepEqual(passReplay(defense(order).ready), { pulses, support, cleared })
  }
})

test('the chase follows travel, stays level and is repeatable across both surfaces', () => {
  const replay = driveReplay()
  assert.equal(replay(0).grip.toFixed(2), '0.44')
  assert.equal(replay(4).grip, 1.1)
  let prev
  for (let frame = 0; frame <= 960; frame++) {
    const state = replay(frame / 120)
    const pose = rallyPose(state)
    assert.ok(Math.abs(pose.eyeX - state.lane) < 1.45)
    assert.ok(pose.eyeZ > 6 && pose.eyeY > 2)
    if (prev) assert.ok(Math.abs(pose.eyeX - prev.eyeX) < 0.09)
    prev = pose
  }
  const drift = replay(0.94)
  assert.ok(drift.keys.has('a') && drift.slide)
  const pose = rallyPose(drift)
  assert.ok(pose.yaw < -0.3 && pose.steer < 0 && pose.skid > 0.5)
  assert.ok(rallyPose(replay(5.25)).yaw > 0.3)
  assert.deepEqual(drift, replay(0.94))
  assert.equal(rallyPose({ ...drift, speed: 0 }).skid, 0)
  const straight = startDrive()
  for (const distance of [0, 40, 110, 800]) {
    assert.deepEqual(rallyPose({ ...straight, distance }), rallyPose(straight))
  }
})

test('the driving model carries momentum, countersteers, brakes to rest and respects the UGAS tire limits', () => {
  function check(mud, dt) {
    const mods = tires()(mud)
    let car = startDrive()
    function hold(keys, duration) {
      for (let i = 0; i < Math.round(duration / dt); i++) car = driveStep(car, dt, new Set(keys), mods)
      return car
    }
    const slide = hold(['shift', 'd'], 0.6)
    const recover = hold([], 0.1)
    assert.ok(recover.lane > slide.lane && recover.slip > 0)
    hold(['s'], 9)
    assert.equal(car.speed, 0)
    const parked = hold([], 0.6)
    assert.equal(parked.speed, 0)
    assert.equal(parked.lateral, 0)
    assert.equal(rallyPose(parked).skid, 0)
    const accelerating = hold(['w'], 4)
    assert.ok(accelerating.speed > 0 && accelerating.speed < mods.maxSpeed)
    const edge = hold(['w', 'a'], 8)
    assert.ok(Math.abs(edge.lane) <= 5 && Math.abs(rallyPose(edge).eyeX) < 6)
    return { slide, accelerating }
  }
  const mud = check(true, 1 / 60)
  const pavement = check(false, 1 / 60)
  assert.ok(mud.slide.slip > pavement.slide.slip)
  assert.ok(mud.accelerating.speed < pavement.accelerating.speed)
  assert.deepEqual(mud, check(true, 1 / 30))
})

test('road curvature stays fixed relative to the rails, including as the car progresses through a bend', () => {
  for (const distance of [0, 39, 90, 254]) {
    const before = roadFrame(distance)
    const after = roadFrame(distance + 5)
    const angle = roadHeading(distance + 5) - roadHeading(distance)
    const origin = before(5, 0)
    for (const s of [-6, 0, 34, 78])
      for (const side of [-7, 7]) {
        const a = before(s + 5, side)
        const b = after(s, side)
        const x = b.x * Math.cos(angle) - b.z * Math.sin(angle)
        const z = b.z * Math.cos(angle) + b.x * Math.sin(angle)
        assert.ok(Math.hypot(origin.x + x - a.x, origin.z + z - a.z) < 1e-6)
      }
  }
})

test('the four tire tracks stay on the road through a bend and survive releasing the brake', () => {
  const replay = driveReplay()
  for (const [then, now] of [
    [0.84, 0.94],
    [4.31, 4.5],
    [5.15, 5.25],
  ]) {
    const earlier = replay(then)
    const car = replay(now)
    const road = roadFrame(car.distance)
    const history = tirePath(car, road)
    const at = history.find((frame) => frame.time === earlier.time)
    const center = road(earlier.distance - car.distance, earlier.lane)
    const heading = center.angle + rallyPose(earlier).yaw
    for (const x of [-0.91, 0.91]) {
      for (const z of [-1.3, 1.3]) {
        const mark = contactPatch(at, { x, z })
        assert.ok(Math.abs(mark.x - center.x - x * Math.cos(heading) + z * Math.sin(heading)) < 1e-6)
        assert.ok(Math.abs(mark.z - center.z - z * Math.cos(heading) - x * Math.sin(heading)) < 1e-6)
        assert.ok(mark.pressure > 0 && mark.pressure <= 1)
        if (earlier.braking) assert.equal(contactPatch(history[0], { x, z }).pressure, 0)
      }
    }
  }
})

test('tire spray follows surface, slide and wheel load, then stops with the car', () => {
  const replay = driveReplay()
  function patch(car, x = 1, z = 1) {
    const [frame] = tirePath(car, roadFrame(car.distance))
    return contactPatch(frame, { x, z })
  }
  const mud = replay(0)
  assert.ok(patch(mud).spray > patch({ ...mud, mud: false }).spray)
  const drift = replay(0.94)
  assert.ok(patch(drift).spray > patch(mud).spray)
  assert.ok(patch(drift).spray > patch(drift, -1).spray)
  assert.ok(patch(drift).pressure > patch(drift, 1, -1).pressure)
  const mods = { ...tires()(false), mud: false }
  const rest = driveStep(drift, 5, new Set(['s']), mods)
  const parked = driveStep(rest, 2, new Set(), mods)
  assert.equal(patch(parked).spray, 0)
  assert.deepEqual(parked.trail, rest.trail)
  assert.ok(parked.trail.every((frame) => !('trail' in frame)))
  assert.deepEqual(replay(0.94), drift)
})

test('the displayed commands and effects follow damage, sport tires, swaps and order timing', () => {
  assert.equal(dashInput(0.91, dash(40), 'Space').value, 'Health 40 / 40')
  assert.equal(dashInput(0.92, dash(40), 'Space').value, 'Health 40 → 0')
  assert.equal(dashInput(0.92, dash(20), 'Space').value, 'Health 40 → 20')
  const keys = new Set(['d', 'shift'])
  const mods = tires()(true)
  const car = driveStep(startDrive(), 0.1, keys, mods)
  assert.ok(car.slide && car.turn > 0)
  const input = driveInput({ mud: true, keys, ...mods })
  assert.deepEqual(
    input.buttons.filter(([, active]) => active).map(([key]) => key),
    ['D', 'Shift'],
  )
  assert.equal(input.value, 'Mud · Grip 0.44')
  assert.equal(gemInput([15, 21], cascade()[2]).value, '×3 combo · ×2 chain · +600')
  assert.equal(orderInput(defense('train'), 32).value, 'Unit ready · Turret 3s')
  assert.equal(orderInput(defense('build'), 32.5).value, 'Area effect · 2 marked')
})
