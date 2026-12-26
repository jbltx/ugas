import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createWorld } from '@ugas/runtime'
import { Session, hp, hz, timers, playback } from '../src/quest/session.js'
import { chapters, defaults } from '../src/quest/chapters.js'
import { definitions, compile } from '../src/quest/definitions.js'

function advance(g, ticks) {
  for (let t = 0; t < ticks; t++) g.step()
}
function use(g, action, ticks = 0) {
  g.command('use', action)
  advance(g, ticks)
}
function snapshot(g) {
  return {
    events: g.log,
    hero: g.hero && [g.hero.x, g.hero.z, hp(g.hero), ...g.hero.gc.explicitTags()],
    enemies: g.enemies.map((e) => [e.id, hp(e), e.x, e.z]),
    potions: g.potions,
    complete: g.complete,
    dead: g.defeated,
  }
}
function verify(g) {
  const replay = playback(JSON.parse(JSON.stringify(g.trace())))
  while (replay.step()) {}
  assert.deepEqual(snapshot(replay.sim), snapshot(g))
}

test('every chapter exports loadable UGAS rules at both editor limits', () => {
  for (const [i, c] of chapters.entries()) {
    for (const limit of [2, 3]) {
      const values = { ...defaults }
      if (c.rule) values[c.rule[0]] = c.rule[limit]
      const docs = definitions(i + 1, values)
      assert.ok(docs[c.file], c.title)
      const world = createWorld(compile(docs), 'EmberSanctum')
      assert.deepEqual(world.instanceIds, i ? ['hero'] : [])
    }
  }
})
test('a recorded run crosses all sixteen checkpoints and replays exactly', () => {
  let seed
  for (let n = 1; n <= 16; n++) {
    const g = new Session(n, { health: 120 }, seed)
    g.command('begin')
    if (n === 3) g.command('walk', [g.marker.x, g.marker.z])
    if (g.prop || n === 9) use(g, 'interact', 80)
    if (n === 8) {
      g.command('equip')
      g.command('equip')
    }
    if (n === 14) g.command('socket')
    if (n === 12) {
      use(g, 'dash', 12)
      use(g, 'flame', 28)
      use(g, 'spin', 80)
    }
    if (n === 16) g.command('encounter', 'guardian')
    if ([10, 13, 15, 16].includes(n)) {
      for (let i = 0; i < 32 && !g.complete && !g.defeated; i++)
        use(g, n > 10 && i % 3 === 0 ? 'flame' : 'attack', 26)
    }
    advance(g, 100)
    assert.equal(g.complete, true, g.chapter.title)
    verify(g)
    seed = g.nextSeed()
  }
})
test('movement is granted on demand and Haste changes only the current Speed', () => {
  const g = new Session(3)
  g.command('direction', [1, 0])
  advance(g, 8)
  assert.equal(g.hero.x, 0)
  assert.equal(g.hero.gc.grantedAbilities().length, 0)
  g.command('begin')
  advance(g, hz)
  assert.ok(Math.abs(g.hero.x - 4) < 1e-6)
  const h = new Session(4, { speed: 3, haste: 2 })
  h.command('begin')
  assert.equal(h.hero.gc.currentValue('Speed'), 6)
  assert.equal(h.hero.gc.baseValue('Speed'), 3)
  advance(h, hz * 3)
  assert.equal(h.hero.gc.currentValue('Speed'), 3)
  assert.ok(h.complete)
})
test('inventory, effect-owned grants, healing limits and stacking use the active controller', () => {
  const g = new Session(8)
  const hasSkill = () => g.hero.gc.grantedAbilities().some((a) => a.ability === 'GA_FlameStrike')
  assert.ok(!hasSkill())
  g.command('begin')
  assert.ok(hasSkill())
  g.command('equip')
  assert.ok(!hasSkill())
  g.command('equip')
  assert.ok(hasSkill() && g.complete)
  const heal = new Session(11, { healing: 80 })
  heal.command('begin')
  assert.equal(hp(heal.hero), 100)
  assert.equal(heal.potions, 2)
  use(heal, 'heal')
  assert.equal(heal.potions, 2)
  const runes = new Session(14)
  runes.command('begin')
  runes.command('socket')
  runes.command('socket')
  assert.equal(runes.hero.gc.baseValue('WeaponDamage'), 16)
  assert.equal(runes.hero.gc.currentValue('WeaponDamage'), 30)
})
test('an approaching Flame Strike buffers Whirlwind and spends mana on commit', () => {
  const g = new Session(12)
  g.command('begin')
  use(g, 'flame')
  assert.ok(g.destination)
  use(g, 'spin')
  assert.equal(g.queued, 'spin')
  advance(g, hz * 2)
  assert.ok(g.used.has('spin'))
  assert.equal(g.hero.gc.currentValue('Mana'), 45)
  const timer = timers(g.hero, g.docs, g.time).find((t) => t.effect === 'GE_WhirlwindCooldown')
  assert.ok(timer.seconds > 0)
  assert.equal(g.hero.gc.tryActivateAbilityByName('GA_Whirlwind').failed, 'Cooldown')
  verify(g)
})
test('the Oracle blocks physical damage and falls to fire', () => {
  const g = new Session(13)
  g.command('begin')
  g.command('focus', 'oracle')
  const oracle = g.target
  use(g, 'attack', 36)
  assert.equal(hp(oracle), 52)
  assert.ok(g.log.some((e) => e.text.includes('Immunity.Physical')))
  use(g, 'flame', 26)
  assert.equal(hp(oracle), 10)
})
test('death cancels pending hits and defeat ends the simulation with a reproducible pose', () => {
  const g = new Session(10)
  g.command('begin')
  const enemy = g.target
  enemy.x = 0
  enemy.z = 1.5
  enemy.next = 0
  g.step()
  assert.ok(enemy.warning)
  enemy.gc.applyEffect('GE_Crush')
  for (let i = 0; i < 5; i++) enemy.gc.applyEffect('GE_Crush')
  g.damage(enemy, 72)
  advance(g, hz * 2)
  assert.equal(hp(g.hero), 100)
  assert.equal(enemy.gc.tagCount('State.Dead'), 1)
  const loss = new Session(15)
  loss.command('begin')
  advance(loss, 20 * hz)
  assert.ok(loss.defeated)
  assert.ok(loss.time >= loss.hero.until)
  verify(loss)
})

test('free play restores the chosen inventory and both resources between fights', () => {
  const g = new Session(16, { health: 160, healing: 20, charge: 20, potions: 5 })
  g.command('encounter', 'guardian')
  advance(g, 4 * hz)
  assert.ok(hp(g.hero) < 160)
  use(g, 'heal', 45)
  assert.equal(g.potions, 4)
  use(g, 'flame', 25)
  use(g, 'spin', 12)
  assert.ok(g.complete)
  assert.ok(g.hero.gc.currentValue('Mana') < 60)
  g.command('encounter', 'oracle')
  assert.equal(g.potions, 5)
  assert.equal(hp(g.hero), 160)
  assert.equal(g.hero.gc.currentValue('Mana'), 60)
  assert.ok(!g.complete)
  assert.equal(g.target.id, 'oracle')
  assert.equal(g.hero.gc.tagCount('Cooldown.FlameStrike'), 0)
  verify(g)
})

test('only a healing input consumes an elixir in Recovery', () => {
  const g = new Session(11)
  use(g, 'attack')
  assert.equal(g.started, false)
  assert.equal(g.potions, 3)
  use(g, 'heal')
  assert.equal(g.potions, 2)
  assert.ok(g.complete)
  verify(g)
})
