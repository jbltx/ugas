import { test } from 'node:test'
import assert from 'node:assert/strict'
import { loadGame } from '@ugas/runtime'
import {
  batch,
  chapters,
  edit,
  entities,
  field,
  firstDifference,
  forecast,
  heatLimit,
  initial,
  journey,
  legSeconds,
  routeCode,
  simulate,
  span,
  validPlan,
} from '../src/simulation.js'
import { codes, ending, record, restore } from '../src/casebook.js'

test('all fields load alongside the UGAS truck, tags and scene', () => {
  for (const route of [0, 1])
    for (const move of [0, 1, 2]) {
      const plan = initial.map((leg) => ({ ...leg, route, move }))
      const files = [...entities, ...plan.map(field)].map((e) => ({
        path: e.name + '.yaml',
        text: JSON.stringify(e),
      }))
      assert.deepEqual(loadGame(files).issues, [])
    }
})

test('viewer snapshots show the live field, route anchor, reward and expiry', () => {
  const run = journey(initial, 1)
  const truck = (t) => run.advanceTo(t).instances[0]
  assert.deepEqual(truck(0).attributes, { Loot: 60000, Heat: 0, Range: 0, Cover: 0, Focus: 0 })
  assert.deepEqual(truck(1.5).effects, ['JamField1', 'FocusWindow'])
  assert.equal(run.world.activeCues()[0].tag, 'GameplayCue.Jam')
  const at = truck(3.3)
  assert.deepEqual(at.position, [24, 0, -9])
  assert.deepEqual(at.attributes, { Loot: 72000, Heat: 0, Range: 45, Cover: 50, Focus: 0 })
  assert.equal(truck(5.5).attributes.Range, 0)
  assert.deepEqual(run.world.activeCues(), [])
  assert.deepEqual(truck(legSeconds).position, [span, 0, 0])
  assert.equal(truck(legSeconds + 3.3).attributes.Heat, 2)
  assert.deepEqual(truck(legSeconds * 3).position, [span * 3, 0, 0])
  assert.equal(run.result().take, 90000)
  assert.deepEqual(
    journey(edit(initial, 0, { route: 1 }), 1).advanceTo(3.3).instances[0].position,
    [24, 0, 9],
  )
})

test('manual casts respect checkpoint and expiration boundaries', () => {
  const attempt = (trigger) => simulate(edit(initial, 0, { duration: 2, trigger }), 1).trace[0]
  assert.equal(attempt(13).reason, 'Field expired')
  assert.equal(attempt(14).cover, 50)
  assert.equal(attempt(23).focus, 0)
  assert.equal(attempt(24).focus, 20)
  assert.equal(attempt(24).risk, 0)
  assert.equal(attempt(33).reason, 'In range')
  assert.equal(attempt(34).reason, 'Too late')
  assert.equal(attempt(60).range, 0)
  const caught = simulate(initial, 3)
  assert.equal(caught.failed, 2)
  assert.equal(caught.take, 0)
  assert.equal(caught.heat, heatLimit)
})

test('frame pacing, scrubbing and branching preserve the same driver and prefix', () => {
  const full = simulate(initial, 1)
  for (const move of [0, 1, 2])
    for (const route of [0, 1]) {
      const plan = edit(initial, 1, { move, route, radius: 55 })
      const run = journey(plan, 1)
      const expected = simulate(plan, 1)
      assert.deepEqual(expected.trace[0], full.trace[0])
      assert.equal(firstDifference(expected, full), chapters[1].roads[route].name)
      for (let i = 0; i < 224; i++) run.advanceTo(i * 0.101)
      run.advanceTo(24)
      assert.deepEqual(run.result(), expected)
      const seek = journey(plan, 1)
      seek.advanceTo(11.3)
      seek.advanceTo(24)
      assert.deepEqual(seek.result(), expected)
    }
})

test('forecasts use held-out drivers and reproduce all trials including early losses', () => {
  const trials = batch(initial)
  assert.deepEqual([trials.escaped, trials.clean, trials.average], [68, 20, 64160])
  assert.equal(forecast(initial), 60)
  assert.equal(forecast(initial), batch(initial, 1001).escaped)
  assert.deepEqual(
    Array.from({ length: 6 }, (_, i) => batch(edit(initial, 0, { duration: i + 1 })).escaped),
    [50, 53, 61, 68, 65, 59],
  )
  for (const r of trials.runs) {
    assert.deepEqual(r, simulate(initial, r.seed))
    assert.equal(r.trace.length, (r.failed ?? 2) + 1)
    const run = journey(initial, r.seed)
    run.advanceTo(24)
    assert.deepEqual(run.result(), r)
    if (r.failed !== null)
      assert.equal(run.world.getSnapshot().time, r.failed * legSeconds + r.trace.at(-1).arrival)
  }
})

test('all eight routes have reachable endings and the casebook keeps best runs across reloads', () => {
  const state = restore(null)
  for (const code of codes) {
    state.plan = initial.map((leg, i) => ({ ...leg, route: code[i] === 'B' ? 1 : 0 }))
    assert.equal(routeCode(state.plan), code)
    const success = batch(state.plan).runs.find((r) => r.take)
    assert.ok(success, code)
    state.seed = success.seed
    state.leg = 2
    record(state, success)
  }
  assert.equal(new Set(Object.values(state.best).map((r) => ending(r.plan))).size, 8)
  assert.deepEqual(restore(JSON.stringify(state)), state)
  state.seed = 3
  state.plan = initial
  for (let i = 0; i < 16; i++) record(state, simulate(initial, 3))
  assert.equal(state.history.length, 20)
  assert.equal(state.plays, 24)
  assert.equal(state.wins, 8)
  assert.equal(state.best.AAA.seed, 1)
})
test('corrupt, stale and out-of-bounds saves cannot move a player past a failed fork', () => {
  assert.deepEqual(restore('{'), restore(null))
  assert.deepEqual(restore('{"seed":3,"plan":{"move":1}}'), restore(null))
  for (const patch of [{ move: 5 }, { duration: 0 }, { trigger: -1 }, { radius: 44 }, { route: 4 }])
    assert.equal(validPlan(edit(initial, 1, patch)), false)
  const run = batch(initial).runs.find((r) => r.failed === 1)
  const loaded = restore(
    JSON.stringify({
      seed: run.seed,
      plan: initial,
      history: [null],
      leg: 10,
      pin: {},
      best: { AAA: { plan: initial, seed: 3 } },
    }),
  )
  assert.equal(loaded.leg, 1)
  assert.deepEqual(loaded.history, [])
  assert.equal(loaded.pin, null)
  assert.deepEqual(loaded.best, {})
})
