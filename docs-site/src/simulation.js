import { createWorld, loadGame, normalizeEffect } from '@ugas/runtime'
import { version } from './rules.js'

export const ruleset = 'harbor-2'
export const moves = ['Swap', 'Jam', 'Decoy']
export const chapters = [
  {
    title: 'Cross the river',
    district: 'North Harbor',
    roads: [
      {
        name: 'Crown Bridge',
        take: 12000,
        risk: 52,
        best: 1,
        story: 'The bridge is empty. One red light watches the span.',
      },
      {
        name: 'Pier Nine',
        take: 30000,
        risk: 79,
        best: 2,
        story: 'A second bag waits on the pier. So does the dock patrol.',
      },
    ],
  },
  {
    title: 'Cut through town',
    district: 'The Exchange',
    roads: [
      {
        name: 'Union Square',
        take: 16000,
        risk: 61,
        best: 0,
        story: 'Blend into the last shift leaving the financial district.',
      },
      {
        name: 'Mint Street',
        take: 36000,
        risk: 84,
        best: 1,
        story: 'Pick up the mint’s payroll under the glare of the lights.',
      },
    ],
  },
  {
    title: 'Lose the tail',
    district: 'South Docks',
    roads: [
      {
        name: 'Ferry Road',
        take: 18000,
        risk: 64,
        best: 2,
        story: 'The night ferry is pulling out. Leave a ghost on the quay.',
      },
      {
        name: 'Freight Line',
        take: 42000,
        risk: 91,
        best: 0,
        story: 'One final pickup. Ride out with the mail train before dawn.',
      },
    ],
  },
]
export const initial = chapters.map((_, i) => ({
  route: 0,
  move: [1, 2, 0][i],
  duration: 4,
  radius: 45,
  trigger: 15,
}))
export const heatLimit = 4
export const legSeconds = 8
export const span = 48
export const focusSeconds = 1
export const focusBonus = 20
export const road = (plan, i) => chapters[i].roads[plan[i].route]
export const edit = (plan, i, patch) => plan.map((leg, j) => (j === i ? { ...leg, ...patch } : leg))
export const routeCode = (plan) => plan.map((l) => (l.route ? 'B' : 'A')).join('')
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max
export const validSeed = (n) => integer(n, 1, 100)
export function validPlan(p) {
  return (
    Array.isArray(p) &&
    p.length === chapters.length &&
    p.every(
      (l) =>
        l &&
        integer(l.route, 0, 1) &&
        integer(l.move, 0, 2) &&
        integer(l.duration, 1, 6) &&
        integer(l.radius, 15, 65) &&
        l.radius % 5 === 0 &&
        integer(l.trigger, 0, 60),
    )
  )
}

// Host route in world coordinates. Both the road mesh and the runtime anchors use this curve.
export function lane(x, route) {
  const t = Math.min(1, Math.max(0, (Math.min(x, span - x) - 4) / 16))
  return t ? (route ? 9 : -9) * t * t * (3 - 2 * t) : 0
}
const entity = (type, name, fields) => ({
  $schema: `https://ugas.jbltx.com/${version}/schemas/${type}.json`,
  name,
  ...fields,
})
export const entities = [
  entity('attribute_set', 'Cargo', {
    attributes: Object.entries({ Loot: 60000, Heat: 0, Range: 0, Cover: 0, Focus: 0 }).map(
      ([name, defaultBaseValue]) => ({ name, defaultBaseValue }),
    ),
  }),
  entity('gameplay_controller', 'VaultTruck', {
    ownerActor: { actorType: 'Truck' },
    attributeSets: ['Cargo'],
  }),
  entity('gameplay_effect', 'FocusWindow', {
    durationPolicy: 'HasDuration',
    duration: focusSeconds,
    modifiers: [{ attribute: 'Focus', operation: 'Override', magnitude: focusBonus }],
  }),
  entity('gameplay_tag', 'HarborTags', { tags: moves.map((name) => 'GameplayCue.' + name) }),
  entity('scene', 'Harbor', {
    placements: [{ instanceId: 'truck', controller: 'VaultTruck', position: [0, 0, 0] }],
  }),
]
let game
function harbor() {
  if (!game) {
    const loaded = loadGame(
      entities.map((entity) => ({ path: entity.name + '.yaml', text: JSON.stringify(entity) })),
    )
    if (loaded.issues.length) throw new Error(JSON.stringify(loaded.issues))
    game = loaded.game
  }
  return createWorld(game, 'Harbor')
}
export function field(leg, i) {
  const { move, radius, duration, route } = leg
  const affinity = chapters[i].roads[route].best === move
  return entity('gameplay_effect', moves[move] + 'Field' + (i + 1), {
    durationPolicy: 'HasDuration',
    duration,
    gameplayCues: ['GameplayCue.' + moves[move]],
    modifiers: [
      { attribute: 'Range', operation: 'Override', magnitude: radius },
      { attribute: 'Cover', operation: 'Override', magnitude: affinity ? 50 : [25, 30, 20][move] },
    ],
  })
}

// Draw every driver's inputs before making any decisions. A fork never re-rolls a later leg.
export function driver(seed) {
  let state = ((seed + 1) * 2654435761) >>> 0
  const next = (n) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) % n
  }
  return chapters.map(() => ({ arrival: (32 + next(23)) / 10, distance: 22 + next(35), roll: next(100) }))
}
export const exposure = (l) => Math.max(0, l.duration - 4) * 12 + Math.max(0, l.radius - 45)
export const heatCost = (l) => (l.route ? 3 : 2)

// Event times, including manual casts, are absolute. Advancing one frame or a whole
// chapter crosses exactly the same events. The host scores risk using UGAS attributes.
export function journey(plan, seed) {
  const world = harbor()
  const truck = world.controller('truck')
  const inputs = driver(seed)
  const trace = []
  let clock = 0,
    failed = null,
    handle
  function pose(t) {
    const i = Math.min(plan.length - 1, Math.floor(t / legSeconds))
    const local = t - i * legSeconds
    const { arrival } = inputs[i]
    const x =
      (span / 2) * (local <= arrival ? local / arrival : 1 + (local - arrival) / (legSeconds - arrival))
    const z = lane(x, plan[i].route)
    const yaw = -Math.atan2(lane(x + 0.01, plan[i].route) - lane(x - 0.01, plan[i].route), 0.02)
    world.setAnchorPose('truck', [i * span + x, 0, z], [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)])
  }
  function resolve(i) {
    const leg = plan[i],
      target = road(plan, i)
    const { arrival, distance, roll } = inputs[i]
    const range = truck.currentValue('Range')
    const active = range >= distance
    const focus = active ? truck.currentValue('Focus') : 0
    const cover = active ? truck.currentValue('Cover') + focus : 0
    const risk = Math.max(0, Math.min(100, target.risk - cover + (range ? exposure(leg) : 0)))
    const spotted = roll < risk
    const added = spotted ? heatCost(leg) : 0
    const gain = spotted ? 0 : target.take
    const reason =
      leg.trigger / 10 > arrival
        ? 'Too late'
        : !range
          ? 'Field expired'
          : !active
            ? 'Out of range'
            : 'In range'
    truck.applyEffect(
      normalizeEffect({
        name: 'Checkpoint' + (i + 1),
        durationPolicy: 'Instant',
        modifiers: [
          { attribute: 'Heat', operation: 'Add', magnitude: added },
          { attribute: 'Loot', operation: 'Add', magnitude: gain },
        ],
      }),
    )
    const heat = truck.currentValue('Heat')
    if (heat >= heatLimit) failed = i
    trace.push({
      target: target.name,
      move: moves[leg.move],
      arrival,
      distance,
      range,
      cover,
      focus,
      reason,
      risk,
      roll,
      spotted,
      added,
      gain,
      heat,
      loot: truck.currentValue('Loot'),
    })
  }
  const events = plan.flatMap((leg, i) => {
    const start = i * legSeconds
    return [
      {
        at: start + leg.trigger / 10,
        run: () => {
          if (!trace[i]) {
            handle = truck.applyEffect(normalizeEffect(field(leg, i))).handle
            truck.applyEffect('FocusWindow')
          }
        },
      },
      { at: start + inputs[i].arrival, run: () => resolve(i) },
      {
        at: start + legSeconds,
        run: () => {
          if (handle) truck.removeEffect(handle)
        },
      },
    ].sort((a, b) => a.at - b.at)
  })
  function advanceTo(time) {
    if (time < clock) throw new Error('Start a fresh journey to rewind')
    const end = Math.min(time, legSeconds * plan.length)
    if (clock === end && events[0]?.at !== clock) return world.getSnapshot()
    function step(t) {
      pose(t)
      world.advance(t - clock)
      clock = t
    }
    while (failed === null && events.length && events[0].at <= end) {
      const event = events.shift()
      step(event.at)
      event.run()
    }
    // Publish effects applied on the last tick, even when stopped at a checkpoint.
    step(failed === null ? end : clock)
    return world.getSnapshot()
  }
  function result() {
    const loot = truck.currentValue('Loot')
    return {
      seed,
      trace: [...trace],
      failed,
      heat: truck.currentValue('Heat'),
      take: failed === null && clock === plan.length * legSeconds ? loot : 0,
    }
  }
  return { world, advanceTo, result, inputs }
}
export function simulate(plan, seed) {
  const run = journey(plan, seed)
  run.advanceTo(legSeconds * plan.length)
  return run.result()
}
export function batch(plan, first = 1, size = 100) {
  const runs = Array.from({ length: size }, (_, i) => simulate(plan, first + i))
  const escaped = runs.filter((r) => r.failed === null).length
  const clean = runs.filter((r) => !r.heat).length
  const average = Math.round(runs.reduce((sum, r) => sum + r.take, 0) / size)
  return { runs, escaped, clean, average }
}
export const forecast = (plan) => batch(plan, 1001).escaped
export function firstDifference(a, b) {
  const i = a.trace.findIndex((step, i) => JSON.stringify(step) !== JSON.stringify(b.trace[i]))
  return i < 0 ? 'Identical observations' : a.trace[i].target
}
