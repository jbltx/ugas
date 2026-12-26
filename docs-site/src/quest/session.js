import { ControllerGroup, controllerFromConfig } from '@ugas/runtime'
import { chapters, defaults, labels, skills } from './chapters.js'
import { compile, definitions } from './definitions.js'

export const hz = 30
export const abilities = {
  attack: 'Attack',
  dash: 'Dash',
  flame: 'FlameStrike',
  spin: 'Whirlwind',
  heal: 'Restore',
}
const arena = 4.92
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z)
const facing = (a, b) => Math.atan2(b.x - a.x, b.z - a.z)
const value = (a, id) => a.gc.currentValue(id)
export const hp = (a) => value(a, 'Health')
const active = (a, t) => a.gc.tagCount(t) > 0
export const mobs = ['guardian', 'oracle', 'sentinel']
const enemyMoves = {
  guardian: ['Slam', 1.85, 0.72],
  oracle: ['Bolt', 6.5, 0.85],
  sentinel: ['Quake', 3.25, 1.1],
}
const round = (n) => Math.round(n * 100) / 100
function place(a, x, z) {
  z = Math.max(-3.15, z)
  const scale = Math.min(1, arena / Math.hypot(x, z))
  a.x = x * scale
  a.z = z * scale
}
export function timers(a, docs, now) {
  return a.gc.activeEffects().map(({ effect, handle }) => {
    const duration = docs[effect]?.duration
    const start = duration
      ? a.gc.events.findLast((e) => e.handle === handle && e.event === 'applied')?.at
      : undefined
    return { effect, seconds: start === undefined ? null : Math.max(0, duration + start - now) }
  })
}
export function startingPoint(n, rules) {
  return {
    x: 0,
    z: 0,
    hp: n === 11 ? rules.health - 35 : rules.health,
    mana: n >= 12 ? 60 : n >= 7 ? rules.charge : 0,
    potions: n >= 8 ? rules.potions : 0,
    equipped: n >= 9,
    runes: n >= 15 ? 2 : 0,
  }
}

// The host records intentions at fixed simulation ticks. Rendering, camera
// motion and time spent in the inspector never enter the command stream.
export class Session {
  constructor(n = 1, options = {}, seed) {
    this.n = n
    this.rules = { ...defaults, ...options }
    this.seed = { ...(seed ?? startingPoint(n, this.rules)) }
    this.docs = definitions(n, this.rules)
    this.game = compile(this.docs)
    this.group = new ControllerGroup()
    this.tick = 0
    this.commands = []
    this.log = []
    this.changes = []
    this.enemies = []
    this.started = false
    this.complete = false
    this.defeated = false
    this.stage = 0
    this.used = new Set()
    this.potions = this.seed.potions
    this.equipped = false
    this.runes = 0
    this.direction = [0, 0]
    if (n >= 3) this.spawnHero()
    if (n === 10) {
      const target = this.spawn('guardian')
      target.gc.applyEffect('GE_Marked')
    }
    if (n === 16) this.started = true
  }
  get time() {
    return this.tick / hz
  }
  get moving() {
    return this.n > 3 || (this.n === 3 && this.started)
  }
  get alive() {
    return this.enemies.filter((a) => !a.dead)
  }
  get target() {
    return this.alive.find((a) => a.id === this.selected) ?? this.alive[0]
  }
  get fighting() {
    return this.started && [10, 13, 15, 16].includes(this.n) && this.alive.length > 0 && !this.defeated
  }
  get chapter() {
    return chapters[this.n - 1]
  }
  get actions() {
    const ids = []
    if (this.prop && !this.complete) ids.push('interact')
    if (this.started && this.n === 9 && !this.complete) ids.push('interact')
    if (this.n >= 10 && (this.started || this.n > 10)) ids.push('attack')
    if (this.n >= 11) ids.push('heal')
    if (this.n > 12 || (this.n === 12 && this.started)) ids.push('dash', 'flame', 'spin')
    return ids
  }
  event(text, kind = 'info') {
    this.log.push({ tick: this.tick, text, kind })
    if (this.log.length > 180) this.log.shift()
  }
  number(actor, text, kind) {
    this.changes.push({ at: this.time, x: actor.x, z: actor.z, text, kind })
  }
  actor(id, x, z, baseValues) {
    const a = { id, x, z, yaw: 0.25, move: false, until: 0, hit: -10, action: null, spawn: this.time }
    const name = id === 'hero' ? 'Wanderer' : mobs.includes(id) ? labels[id] : 'Relic'
    a.gc = controllerFromConfig(this.game, name, {
      group: this.group,
      anchor: () => [a.x, 0, a.z],
      baseValues,
    })
    if (a.gc.refusedGrants().length) throw Error('Invalid grants on ' + id)
    return a
  }
  spawnHero() {
    const base = { Health: this.n === 2 ? this.rules.health : Math.min(this.seed.hp, this.rules.health) }
    if (this.n >= 6) base.Mana = this.seed.mana
    this.hero = this.actor('hero', this.seed.x, this.seed.z, base)
    if (this.n > 2) this.hero.spawn = -1
    const pending = this.n === 3 ? ['GA_Move'] : this.n === 12 ? ['GA_Dash', 'GA_Whirlwind'] : []
    this.pending = pending
    for (const grant of this.hero.gc.grantedAbilities())
      if (pending.includes(grant.ability)) this.hero.gc.ungrantAbility(grant.handle)
    if (this.seed.equipped) this.equip(true)
    for (let i = 0; i < this.seed.runes; i++) this.socket()
  }
  spawn(id) {
    const p = this.hero
    const sign = p.x > 0 ? -1 : 1
    const offset = id === 'oracle' ? -sign : sign
    const foe = this.actor(id, offset * 2.8, id === 'oracle' ? 1.9 : -1.88)
    if (distance(foe, p) < 2.5) place(foe, -p.x, -p.z - 1)
    foe.yaw = facing(foe, p)
    foe.next = this.time + 0.8
    this.enemies.push(foe)
    this.selected ??= id
    return foe
  }
  equip(on) {
    if (this.equipped === on) return
    if (on) this.hero.gc.applyEffect('GE_Emberbrand')
    else this.hero.gc.removeEffectsNamed('GE_Emberbrand')
    this.equipped = on
    this.event(on ? 'Emberbrand granted Flame Strike.' : 'Flame Strike removed with Emberbrand.', 'gear')
  }
  socket() {
    if (this.runes >= 2) return
    this.hero.gc.applyEffect('GE_Rune')
    this.runes++
    this.event('Rune ' + this.runes + ' equipped · damage ' + round(value(this.hero, 'WeaponDamage')), 'gear')
  }
  finish() {
    if (this.complete) return
    this.complete = true
    this.event(this.n === 16 ? 'Encounter won' : 'Chapter complete · ' + this.chapter.title, 'win')
  }
  encounter(id) {
    if (!mobs.includes(id) || this.alive.length) return
    for (const e of this.enemies) e.gc.destroy()
    this.enemies = []
    this.selected = null
    this.complete = false
    this.potions = this.rules.potions
    this.queued = null
    this.destination = null
    // Free play starts each challenge from a fresh, fully supplied checkpoint.
    this.hero.gc.applyEffect('GE_Rest')
    for (const { handle, effect } of this.hero.gc.activeEffects()) {
      if (effect.endsWith('Cooldown') || effect === 'GE_Slow') this.hero.gc.removeEffect(handle)
    }
    this.spawn(id)
    this.event('Rested and resupplied. ' + labels[id] + ' entered the sanctuary.')
  }
  begin() {
    const n = this.n
    if (this.started) return
    this.started = true
    this.startTick = this.tick
    for (const key of this.pending ?? []) this.hero.gc.grantAbility(key)
    if (n === 1) {
      this.event('Scene loaded · 0 controllers.')
      this.finish()
    }
    if (n === 2) {
      this.spawnHero()
      this.event('Wanderer created · ' + hp(this.hero) + ' HP.')
      this.finish()
    }
    if (n === 3) {
      this.marker = { id: 'marker', x: -2.45, z: 1.12 }
      this.event('Move granted. Walk to the orange beacon.')
    }
    if (n === 4) {
      this.hero.gc.applyEffect('GE_Haste')
      this.event(
        'Speed ' + this.rules.speed + ' → ' + round(value(this.hero, 'Speed')) + ' m/s for 3 seconds.',
      )
    }
    if (n >= 5 && n <= 7) {
      const [id, x, z] = [
        ['quartz', 2.85, 0.45],
        ['beacon', -1.5, -2.38],
        ['coffer', -1.35, 3.37],
      ][n - 5]
      this.prop = this.actor(id, x, z)
      if (distance(this.prop, this.hero) < 1.4) place(this.prop, -x, -z)
      this.event(labels[id] + ' placed · reach ' + this.rules.reach + ' m.')
    }
    if (n === 8) {
      this.equip(true)
      this.stage = 1
    }
    if (n === 9) {
      this.spawn('guardian')
      this.event('Wardens are hostile to Wayfarers.')
    }
    if (n === 10) {
      this.event('The Guardian approaches. Strike when it is in reach.')
    }
    if (n === 11) this.use('heal')
    if (n === 12) {
      this.spawn('guardian')
      this.event('Training target ready. It will not retaliate.')
    }
    if (n === 13) {
      this.spawn('guardian')
      this.spawn('oracle')
      this.event('Oracle · immune to physical damage.', 'warn')
    }
    if (n === 14) this.socket()
    if (n === 15) {
      this.spawn('sentinel')
      this.event('Watch the ground for Quake.', 'warn')
    }
  }
  command(type, arg) {
    if (this.defeated) return
    if (type === 'direction' && arg.every((v, i) => v === this.direction[i])) return
    this.commands.push([this.tick, type, arg ?? null])
    this.handle(type, arg)
  }
  handle(type, arg) {
    if (type === 'begin') return this.begin()
    if (type === 'encounter' && this.n === 16) return this.encounter(arg)
    if (type === 'direction') {
      this.direction = arg
      if (arg.some(Boolean)) {
        this.destination = null
        this.queued = null
      }
    } else if (type === 'walk' && this.moving) {
      this.queued = null
      this.destination = { x: arg[0], z: arg[1], range: 0.08 }
      place(this.destination, ...arg)
    } else if (type === 'focus' && this.alive.some((e) => e.id === arg)) {
      this.selected = arg
      this.queued = null
      this.destination = null
    } else if (type === 'equip' && this.n >= 8 && this.hero) {
      if (!this.started && this.n === 8) return this.begin()
      this.equip(!this.equipped)
      if (this.n === 8) {
        if (!this.equipped) this.stage = 2
        else if (this.stage === 2) this.finish()
      }
    } else if (type === 'socket' && this.n === 14) {
      if (!this.started) return this.begin()
      this.socket()
      if (this.runes === 2) this.finish()
    } else if (type === 'use' && this.actions.includes(arg)) {
      if (this.n === 11 && !this.started && arg === 'heal') return this.begin()
      this.use(arg)
    }
  }
  use(id) {
    const p = this.hero
    if (!p || this.defeated) return
    let name = abilities[id],
      victim
    if (id === 'interact') {
      name = { 5: 'Attune', 6: 'Charge', 7: 'Open', 9: 'Mark' }[this.n]
      victim = this.prop ?? this.target
    } else if (id === 'attack' || id === 'flame') {
      victim = this.target
      if (!victim) return this.event('Select a live target first.', 'warn')
      if (id === 'flame' && !this.equipped)
        return this.event('Equip Emberbrand to grant Flame Strike.', 'warn')
    }
    if (id === 'heal') {
      if (!this.potions) return this.event('Your pack is out of elixirs.', 'warn')
      if (hp(p) >= this.rules.health) return this.event('Health is full. Elixir kept.')
    }
    // Buffer the next input during the approach or the current animation.
    // A dodge is an interrupt and always takes priority.
    if (id !== 'dash' && (this.time < p.until || this.destination?.action)) {
      if (this.destination?.action !== id) this.queued = id
      return
    }
    if (id === 'dash') this.queued = null
    const beforeHP = hp(p)
    const key = 'GA_' + name
    const result = p.gc.tryActivateAbilityByName(key, victim?.gc)
    if (!result.activated) {
      if (result.failed === 'Range' && victim) {
        this.destination = { victim, range: this.docs[key].maxRange - 0.09, action: id }
        this.event('Out of range · approaching ' + labels[victim.id] + '.')
        return
      }
      const reason = { Cost: 'Not enough mana', Cooldown: 'Cooling down', Granted: 'Ability not granted' }
      return this.event(name + ' · ' + (reason[result.failed] ?? result.failed), 'warn')
    }
    this.destination = null
    if (victim) p.yaw = facing(p, victim)
    this.used.add(id)
    this.event(key + ' activated.', 'skill')
    if (this.docs[key].cost)
      this.number(p, this.docs[this.docs[key].cost].modifiers[0].magnitude + ' MP', 'mana')
    if (id === 'interact') {
      if (this.n === 7) {
        this.potions = this.rules.potions
        this.event('Found Emberbrand and ' + this.potions + ' ruby elixirs.', 'gear')
      }
      if (this.n === 6) this.number(p, '+' + this.rules.charge + ' MP', 'mana')
      this.animate(p, 'cast', 0.8)
      this.finish()
    } else if (id === 'heal') {
      this.potions--
      this.animate(p, 'heal', 1.25)
      this.number(p, '+' + round(hp(p) - beforeHP) + ' HP', 'heal')
      if (this.n === 11) this.finish()
    } else if (id === 'dash') {
      if (this.direction.some(Boolean)) p.yaw = Math.atan2(...this.direction)
      this.animate(p, 'dash', 0.26)
    } else {
      this.animate(p, id, id === 'attack' ? 0.72 : 0.65)
    }
    if (this.n === 12 && ['dash', 'spin', 'flame'].every((k) => this.used.has(k))) this.finish()
  }
  animate(a, action, seconds) {
    a.action = action
    a.since = this.time
    a.until = this.time + seconds
  }
  stepActor(a, yaw, speed) {
    const d = speed / hz
    place(a, a.x + Math.sin(yaw) * d, a.z + Math.cos(yaw) * d)
    a.move = true
    a.yaw = yaw
  }
  move() {
    const p = this.hero
    p.move = false
    if (this.time < p.until) {
      if (p.action === 'dash') this.stepActor(p, p.yaw, 10)
      return
    }
    if (this.queued && !this.destination) {
      const skill = this.queued
      this.queued = null
      if (this.actions.includes(skill)) this.use(skill)
      return
    }
    let [x, z] = this.direction
    const dest = this.destination
    if (dest) {
      const to = dest.victim ?? dest
      if (to.dead) this.destination = null
      else if (distance(p, to) <= dest.range) {
        this.destination = null
        if (dest.action) this.use(dest.action)
        return
      } else {
        x = to.x - p.x
        z = to.z - p.z
      }
    }
    if (!(x || z)) return
    if (!active(p, 'State.Moving')) {
      const result = p.gc.tryActivateAbilityByName('GA_Move')
      if (result.activated && !this.used.has('move')) {
        this.used.add('move')
        this.event('GA_Move · State.Moving granted.', 'skill')
      }
    }
    if (active(p, 'State.Moving'))
      this.stepActor(
        p,
        Math.atan2(x, z),
        Math.min(value(p, 'Speed'), dest ? Math.hypot(x, z) * hz : Infinity),
      )
    if (this.marker && distance(p, this.marker) < 0.46) {
      this.marker = null
      this.finish()
    }
  }
  enemyTurn(e) {
    e.move = false
    if (!this.fighting || this.time < e.until) return
    const [name, radius, delay] = enemyMoves[e.id]
    const d = distance(e, this.hero)
    e.yaw = facing(e, this.hero)
    if (d > radius - 0.34) this.stepActor(e, e.yaw, e.id === 'sentinel' ? 1.65 : 1.38)
    else if (this.time >= e.next) {
      const attempt = e.gc.tryActivateAbilityByName('GA_' + name, this.hero.gc)
      if (!attempt.activated) return
      this.animate(e, e.id === 'oracle' ? 'cast' : 'attack', delay + 0.48)
      e.warning = { radius, ends: this.time + delay, delay }
      e.next = this.time + this.docs['GE_' + name + 'Cooldown'].duration
      this.event(labels[e.id] + ' · ' + name, 'warn')
    }
  }
  damage(a, before) {
    const lost = before - hp(a)
    if (lost <= 0) return
    this.number(a, '−' + round(lost), 'hurt')
    this.event(labels[a.id] + ' lost ' + round(lost) + ' HP.', 'hit')
    a.hit = this.time
    if (hp(a) > 0) return
    a.dead = true
    a.gc.applyEffect('GE_Dead')
    for (const grant of a.gc.grantedAbilities()) if (grant.active) a.gc.cancelAbility(grant.handle)
    this.animate(a, 'fall', 1.6)
    a.warning = null
    this.event(labels[a.id] + ' · State.Dead', 'warn')
    if (a === this.hero) {
      this.defeated = true
      this.complete = false
      for (const enemy of this.enemies) {
        enemy.warning = null
        enemy.move = false
      }
      return
    }
    this.selected = this.alive[0]?.id
    if (!this.alive.length) {
      if (this.n === 12 && !this.complete) this.spawn('guardian')
      else if (!this.defeated) this.finish()
    }
  }
  step() {
    if (this.n === 1 && !this.started) return
    if (this.defeated) {
      // Let the defeat pose finish while the controllers stay frozen.
      if (this.time < this.hero.until) this.tick++
      return
    }
    const p = this.hero
    const alive = this.alive
    const previous = alive.map(hp)
    const before = p && hp(p)
    if (p && this.moving) this.move()
    for (const foe of alive) this.enemyTurn(foe)
    for (const [i, a] of alive.entries())
      for (const b of alive.slice(i + 1)) {
        const push = (1.45 - distance(a, b)) / 2
        if (push <= 0) continue
        const yaw = facing(b, a),
          dx = Math.sin(yaw) * push,
          dz = Math.cos(yaw) * push
        place(a, a.x + dx, a.z + dz)
        place(b, b.x - dx, b.z - dz)
      }
    // Prevent actors and props from sharing a footprint, including after a dash.
    if (p)
      for (const other of [...alive, ...(this.prop ? [this.prop] : [])]) {
        const gap = distance(p, other)
        if (gap < 1.04) {
          const yaw = facing(other, p)
          place(p, other.x + 1.04 * Math.sin(yaw), other.z + 1.04 * Math.cos(yaw))
        }
      }
    this.group.advance(1 / hz)
    this.tick++
    this.changes = this.changes.filter((c) => this.time - c.at < 1.2)
    if (p) this.damage(p, before)
    for (const [i, foe] of alive.entries()) {
      this.damage(foe, previous[i])
      if (foe.warning && this.time >= foe.warning.ends) foe.warning = null
      if (foe.id === 'oracle') {
        for (const ev of foe.gc.events.slice(foe.read ?? 0)) {
          if (ev.event === 'rejected' && ev.effect === 'GE_Hit') {
            this.number(foe, 'Immune', 'mana')
            this.event('Immunity.Physical · use Flame Strike.', 'warn')
          }
        }
        foe.read = foe.gc.events.length
      }
    }
    if (this.n === 4 && this.started && !this.complete && !active(p, 'State.Haste')) this.finish()
  }
  nextSeed() {
    const p = this.hero
    const next = startingPoint(this.n + 1, this.rules)
    if (!p) return next
    const n = this.n + 1
    next.x = p.x
    next.z = p.z
    next.hp = n === 11 && hp(p) === this.rules.health ? hp(p) - 24 : hp(p)
    if (this.n >= 6) next.mana = value(p, 'Mana')
    next.potions = this.potions
    next.equipped = this.equipped
    next.runes = this.runes
    if ([12, 13, 15, 16].includes(n)) {
      next.mana = 60
      next.hp = this.rules.health
      next.potions = Math.max(2, next.potions)
    }
    return next
  }
  trace() {
    return {
      n: this.n,
      rules: this.rules,
      seed: this.seed,
      commands: this.commands.map((c) => [...c]),
      ticks: this.tick,
    }
  }
}
export function playback(trace) {
  const sim = new Session(trace.n, trace.rules, trace.seed)
  let index = 0
  const feed = () => {
    while (index < trace.commands.length && trace.commands[index][0] === sim.tick) {
      const [, kind, arg] = trace.commands[index++]
      sim.command(kind, arg)
    }
  }
  feed()
  return {
    sim,
    step() {
      if (sim.tick >= trace.ticks) return false
      const tick = sim.tick
      sim.step()
      feed()
      return sim.tick !== tick
    },
  }
}
