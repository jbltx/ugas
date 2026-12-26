import { dashInput, gemInput, orderInput } from '../src/inputs.js'
import { field, passReplay } from '../src/scenes/pass-replay.js'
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
} from '../src/scenes/motion.js'
import { cascade, collapse, defense, dash } from '../src/scenarios.js'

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

test('the displayed commands and effects follow damage, swaps and order timing', () => {
  assert.equal(dashInput(0.91, dash(40), 'Space').value, 'Health 40 / 40')
  assert.equal(dashInput(0.92, dash(40), 'Space').value, 'Health 40 → 0')
  assert.equal(dashInput(0.92, dash(20), 'Space').value, 'Health 40 → 20')
  assert.equal(gemInput([15, 21], cascade()[2]).value, '×3 combo · ×2 chain · +600')
  assert.equal(orderInput(defense('train'), 32).value, 'Unit ready · Turret 3s')
  assert.equal(orderInput(defense('build'), 32.5).value, 'Area effect · 2 marked')
})
