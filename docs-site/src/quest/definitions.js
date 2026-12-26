import { runtimeInfo, loadGame } from '@ugas/runtime'
import { stringify } from 'yaml'

const schema = (type) => 'https://ugas.jbltx.com/v' + runtimeInfo().spec + '/schemas/' + type + '.json'
const change = (attribute, magnitude, operation = 'Add') => ({ attribute, magnitude, operation })
const task = (type, params) => ({ type, params })
const owner = (effectClass) => task('ApplyEffectToOwner', { effectClass })
const target = (effectClass, maxRange, affiliation = 'Hostile') =>
  task('ApplyEffectToTarget', { effectClass, maxRange, affiliation })
const area = (effectClass, radius) =>
  task('ApplyEffectToActorsInRadius', { effectClass, radius, affiliation: 'Hostile' })
const wait = (duration) => task('WaitDelay', { duration })
export function definitions(n, v) {
  const docs = {}
  function add(type, name, data) {
    docs[name] = { $schema: schema(type), name, ...data }
  }
  const tags = new Set()
  const tag = (t) => {
    tags.add(t)
    return t
  }
  function effect(name, modifiers = [], fields = {}) {
    add('gameplay_effect', name, { ...fields, ...(modifiers.length ? { modifiers } : {}) })
    return name
  }
  const status = (name, t, duration) =>
    effect(name, [], { grantedTags: [tag(t)], ...(duration ? { duration } : { durationPolicy: 'Infinite' }) })
  const stats = (name, values) =>
    add('attribute_set', name, {
      attributes: Object.entries(values).map(([name, defaultBaseValue]) => ({
        name,
        defaultBaseValue,
        min: 0,
        ...(['Health', 'Mana'].includes(name) ? { max: 'Max' + name } : {}),
      })),
    })
  function ability(name, tasks, options = {}) {
    add('gameplay_ability', name, { activationBlockedTags: [tag('State.Dead')], ...options, tasks })
    return name
  }
  function skill(id, cost, seconds, tasks, options = {}) {
    const cooldown = status('GE_' + id + 'Cooldown', 'Cooldown.' + id, seconds)
    const price = cost ? { cost: effect('GE_' + id + 'Cost', [change('Mana', -cost)]) } : {}
    return ability('GA_' + id, tasks, { cooldown, ...price, ...options })
  }
  function controller(name, attributeSets, abilities, team, extra = {}) {
    add('gameplay_controller', name, { attributeSets, abilities, ...(team ? { team } : {}), ...extra })
  }
  const vitals = (hp) => [
    {
      name: 'Vitals',
      attributes: [
        { name: 'MaxHealth', baseValue: hp },
        { name: 'Health', baseValue: hp },
      ],
    },
  ]
  const hero = []
  const values = {}
  const placements = []
  if (n >= 2) {
    placements.push({ controller: 'Wanderer', instanceId: 'hero', position: [0, 0, 0], playerIndex: 0 })
    status('GE_Dead', 'State.Dead')
  }
  if (n >= 3) {
    values.Speed = v.speed
    hero.push(ability('GA_Move', [wait(0.15)], { activationOwnedTags: [tag('State.Moving')] }))
  }
  if (n >= 4)
    effect('GE_Haste', [change('Speed', v.haste, 'Multiply')], {
      duration: 3,
      grantedTags: [tag('State.Haste')],
    })
  if (n >= 5) {
    stats('RelicStats', { Resonance: 0 })
    controller('Relic', ['RelicStats'], [])
    status('GE_Attuned', 'State.Attuned')
    hero.push(
      ability('GA_Attune', [target('GE_Attuned', v.reach, 'Neutral')], {
        target: 'Neutral',
        maxRange: v.reach,
      }),
    )
  }
  if (n >= 6) {
    values.MaxMana = 60
    values.Mana = 0
    effect('GE_Charge', [change('Mana', v.charge)])
    hero.push(ability('GA_Charge', [owner('GE_Charge')], { target: 'Neutral', maxRange: v.reach }))
  }
  if (n >= 7) {
    status('GE_Opened', 'State.Opened')
    hero.push(
      ability('GA_Open', [target('GE_Opened', v.reach, 'Neutral')], { target: 'Neutral', maxRange: v.reach }),
    )
  }
  if (n >= 8) {
    values.WeaponDamage = v.damage
    effect('GE_Flame', [
      change('Health', {
        type: 'AttributeBased',
        backingAttribute: 'WeaponDamage',
        source: 'Source',
        coefficient: -2.1,
      }),
    ])
    skill('FlameStrike', 10, 1.8, [wait(0.32), target('GE_Flame', 2.65)], {
      target: 'Hostile',
      maxRange: 2.65,
    })
    effect('GE_Emberbrand', [change('WeaponDamage', 1 + v.bonus / 100, 'Multiply')], {
      durationPolicy: 'Infinite',
      grantedTags: [tag('Item.Equipped.Sword')],
      grantedAbilities: [{ abilityClass: 'GA_FlameStrike', level: 2 }],
    })
  }
  if (n >= 9) {
    status('GE_Marked', 'State.Marked')
    hero.push(ability('GA_Mark', [target('GE_Marked', v.sight)], { target: 'Hostile', maxRange: v.sight }))
    controller('Guardian', vitals(72), n >= 10 ? ['GA_Slam'] : [], 'Wardens')
  }
  if (n >= 10) {
    effect(
      'GE_Hit',
      [
        change('Health', {
          type: 'AttributeBased',
          backingAttribute: 'WeaponDamage',
          source: 'Source',
          coefficient: -1,
        }),
      ],
      { applicationBlockedTags: [tag('Immunity.Physical')] },
    )
    hero.push(
      skill('Attack', 0, 0.72, [wait(0.28), target('GE_Hit', 2.25)], { maxRange: 2.25, target: 'Hostile' }),
    )
    effect('GE_Crush', [change('Health', -12)], { applicationBlockedTags: [tag('State.Dodging')] })
    skill('Slam', 0, 2.6, [wait(0.72), area('GE_Crush', 1.85)])
  }
  if (n >= 11) {
    effect('GE_Restore', [change('Health', v.healing)])
    hero.push(skill('Restore', 0, 2.5, [owner('GE_Restore')]))
  }
  if (n >= 12) {
    effect('GE_Regen', [change('Mana', 5)], {
      durationPolicy: 'Infinite',
      period: { period: 1, executeOnApplication: false },
    })
    hero.push(skill('Dash', 5, 1.5, [wait(0.45)], { activationOwnedTags: [tag('State.Dodging')] }))
    hero.push(skill('Whirlwind', 15, v.cooldown, [wait(0.32), area('GE_Hit', 3.6)]))
  }
  if (n >= 13) {
    effect('GE_Slow', [change('Speed', 0.6, 'Multiply')], {
      duration: v.slow,
      grantedTags: [tag('State.Slow')],
      applicationBlockedTags: [tag('State.Dodging')],
    })
    effect('GE_Bolt', [change('Health', -9)], { applicationBlockedTags: [tag('State.Dodging')] })
    skill('Bolt', 0, 3.8, [wait(0.85), target('GE_Bolt', 6.5), target('GE_Slow', 6.5)], {
      target: 'Hostile',
      maxRange: 6.5,
    })
    controller('Oracle', vitals(52), ['GA_Bolt'], 'Wardens', { ownedTags: [tag('Immunity.Physical')] })
  }
  if (n >= 14)
    effect('GE_Rune', [change('WeaponDamage', v.rune)], {
      durationPolicy: 'Infinite',
      executionPolicy: 'RunInParallel',
      maxInstances: 2,
    })
  if (n >= 15) {
    effect('GE_Quake', [change('Health', -26)], { applicationBlockedTags: [tag('State.Dodging')] })
    skill('Quake', 0, 3.2, [wait(1.1), area('GE_Quake', 3.25)])
    controller('Sentinel', vitals(v.boss), ['GA_Quake'], 'Wardens')
  }
  if (n >= 16) effect('GE_Rest', [change('Health', v.health), change('Mana', values.MaxMana)])
  if (n >= 2) {
    stats('Vitals', { MaxHealth: v.health, Health: v.health })
    if (n >= 3) stats('WandererStats', values)
    controller(
      'Wanderer',
      n >= 3 ? ['Vitals', 'WandererStats'] : ['Vitals'],
      hero,
      'Wayfarers',
      n >= 12 ? { startupEffects: ['GE_Regen'] } : {},
    )
    add('gameplay_tag', 'SanctumTags', { tags: [...tags].map((tag) => ({ tag })) })
  }
  add('scene', 'EmberSanctum', { placements })
  return docs
}

export function files(docs) {
  return Object.entries(docs).map(([id, doc]) => ({ path: id + '.yaml', text: stringify(doc) }))
}
export function compile(docs) {
  const { game, issues } = loadGame(files(docs))
  if (issues.length) throw Error(issues.map((i) => i.path + ' ' + i.message).join('\n'))
  return game
}
