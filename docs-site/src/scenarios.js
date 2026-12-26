import { GameplayController, normalizeEffect } from '@ugas/runtime'

const add = (attribute, magnitude) => ({ attribute, operation: 'Add', magnitude })
const effect = (name, modifiers, settings = {}) => ({ name, modifiers, ...settings })
const attrs = (values) => Object.entries(values).map(([name, baseValue]) => ({ name, baseValue, min: 0 }))

export const dashHit = (damage) => effect('GE_DashHit', [add('Health', -damage)])
export function dash(damage) {
  const target = new GameplayController({ attributes: attrs({ Health: 40 }), effects: [dashHit(damage)] })
  target.applyEffect('GE_DashHit')
  return target.currentValue('Health')
}

export function tires() {
  const gc = new GameplayController({
    attributes: attrs({ TireGripMultiplier: 1, MaxSpeed: 250 }),
    effects: [
      effect(
        'GE_Sport',
        [{ attribute: 'TireGripMultiplier', operation: 'Multiply', channel: 'Upgrades', magnitude: 1.1 }],
        { durationPolicy: 'Infinite' },
      ),
      effect(
        'GE_Biome_Mud',
        [
          { attribute: 'TireGripMultiplier', operation: 'Multiply', channel: 'Surface', magnitude: 0.4 },
          add('MaxSpeed', -30),
        ],
        { durationPolicy: 'Infinite', grantedTags: ['Surface.Mud'] },
      ),
    ],
  })
  gc.applyEffect('GE_Sport')
  let mud
  return (onMud) => {
    if (onMud && !mud) mud = gc.applyEffect('GE_Biome_Mud').handle
    if (!onMud && mud) {
      gc.removeEffect(mud)
      mud = null
    }
    return { grip: gc.currentValue('TireGripMultiplier'), maxSpeed: gc.currentValue('MaxSpeed') }
  }
}

// The board finds matches and resolves gravity. The controller owns the move
// budget, expiring combo instances, chain length and score.
export function scoring() {
  const gc = new GameplayController({
    attributes: attrs({
      MovesRemaining: 25,
      Score: 0,
      BaseMatchValue: 100,
      ComboMultiplier: 1,
      ChainLength: 0,
    }),
    effects: [
      effect('GE_MoveCost', [add('MovesRemaining', -1)]),
      effect('GE_ComboBuild', [add('ComboMultiplier', 1)], {
        duration: 2.5,
        executionPolicy: 'RunInParallel',
      }),
      effect('GE_CascadeChain', [add('ChainLength', 1)], {
        durationPolicy: 'Infinite',
        executionPolicy: 'RunInParallel',
      }),
    ],
  })
  const value = (name) => gc.currentValue(name)
  let chains = []
  return {
    get moves() {
      return value('MovesRemaining')
    },
    get score() {
      return value('Score')
    },
    move() {
      if (!this.moves) return false
      gc.applyEffect('GE_MoveCost')
      return true
    },
    advance: (dt) => gc.advance(dt),
    match(cascade) {
      if (cascade) chains.push(gc.applyEffect('GE_CascadeChain').handle)
      const combo = value('ComboMultiplier'),
        factor = 1 + value('ChainLength')
      const points = value('BaseMatchValue') * combo * factor
      gc.applyEffect(normalizeEffect(effect('GE_MatchClear', [add('Score', points)])))
      gc.applyEffect('GE_ComboBuild')
      return { points, combo, factor, total: value('Score') }
    },
    settle() {
      chains.forEach((h) => gc.removeEffect(h))
      chains = []
    },
  }
}

export const opening = [...'004113044231200140301412210414243043'].map(Number)
export function matches(cells) {
  const hits = new Set()
  for (let i = 0; i < 36; i++)
    for (const step of [1, 6]) {
      if (step === 1 ? i % 6 > 3 : i >= 24) continue
      if (cells[i] === cells[i + step] && cells[i] === cells[i + 2 * step]) {
        hits.add(i)
        hits.add(i + step)
        hits.add(i + 2 * step)
      }
    }
  return [...hits]
}
export function swap(cells, a, b) {
  if (Math.abs((a % 6) - (b % 6)) + Math.abs(Math.floor(a / 6) - Math.floor(b / 6)) !== 1) return false
  ;[cells[a], cells[b]] = [cells[b], cells[a]]
  return true
}
export function collapse(cells, hits, draw) {
  for (let x = 0; x < 6; x++) {
    let write = 30 + x
    for (let i = 30 + x; i >= 0; i -= 6)
      if (!hits.includes(i)) {
        cells[write] = cells[i]
        write -= 6
      }
    while (write >= 0) {
      cells[write] = draw()
      write -= 6
    }
  }
}

// Commander configuration from the strategy pack. Build / train use actual
// ability costs. Sample at whole seconds after the income ticks at that instant.
export function defense(order) {
  const gc = new GameplayController({
    attributes: attrs({ Minerals: 50, Supply: 0 }),
    effects: [
      effect('Income', [add('Minerals', 5)], {
        durationPolicy: 'Infinite',
        period: 1,
        executionPolicy: 'RunInParallel',
      }),
      effect('BuildCost', [add('Minerals', -150)]),
      effect('TrainCost', [add('Minerals', -50), add('Supply', 3)]),
      effect('Building', [], { duration: 20, grantedTags: ['Unit.State.Constructing'] }),
      effect('Training', [], { duration: 15, grantedTags: ['Cooldown.Ability.Train'] }),
    ],
    abilities: [
      { name: 'Build', cost: 'BuildCost', effects: [{ effect: 'Building', target: 'Self' }] },
      { name: 'Train', cost: 'TrainCost', effects: [{ effect: 'Training', target: 'Self' }] },
    ],
  })
  gc.applyEffect('Income')
  gc.applyEffect('Income')
  const queue = order === 'build' ? ['Build', 'Train'] : ['Train', 'Build']
  const grants = new Map(queue.map((n) => [n, gc.grantAbility(n)]))
  const start = {},
    ready = {},
    frames = []
  for (let t = 0; t <= 40; t++) {
    if (t) gc.advance(1)
    const next = queue[0]
    if (next && !gc.checkAbilityActivation(grants.get(next))) {
      gc.tryActivateAbilityByName(next)
      start[next] = t
      queue.shift()
    }
    for (const [action, tag] of [
      ['Build', 'Unit.State.Constructing'],
      ['Train', 'Cooldown.Ability.Train'],
    ]) {
      if (start[action] != null && !gc.explicitTags().has(tag)) ready[action] ??= t
    }
    frames.push({ t, minerals: gc.currentValue('Minerals'), supply: gc.currentValue('Supply') })
  }
  return { order, start, ready, frames }
}

// Deterministic refill stream shared by the player and the worked example.
export function boardGame() {
  const cells = opening.slice(),
    stats = scoring()
  const refill = [2, 3, 4, 1, 0, 2, 3, 4, 0]
  let seed = 321
  const draw = () => refill.shift() ?? (seed = (seed * 16807) % 2147483647) % 5
  return {
    cells,
    stats,
    play(a, b) {
      if (!stats.moves || !swap(cells, a, b)) return null
      stats.move()
      const events = []
      for (let hits = matches(cells); hits.length; hits = matches(cells)) {
        if (events.length) stats.advance(0.2)
        events.push({ ...stats.match(events.length > 0), cells: cells.slice(), hits })
        collapse(cells, hits, draw)
      }
      stats.settle()
      return events
    },
  }
}
export function cascade() {
  const board = boardGame()
  const steps = board.play(1, 7)
  board.stats.advance(1)
  return steps.concat(board.play(15, 21))
}
