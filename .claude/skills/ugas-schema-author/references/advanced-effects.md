# Advanced effects

Read this only when an effect is reapplied, capped, scaled, removes other effects, reads
another attribute, or follows another at expiry. The examples use the `Vitals` set
(`Health`, `Mana`) from SKILL.md. Their tags:

```yaml
# tags_advanced.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_tag.json
tags: [State.Buff.Haste, State.Debuff.Poisoned, State.Debuff.Stunned, State.Immune.Stun]
```

## Reapplying the same effect

`executionPolicy` says what a new application does while one is already running on the target:

- `RunInParallel` (default): each application is its own instance; all count.
- `RunInMerge`: one instance; a new application extends its end to now + duration if that is later.
- `RunInSequence`: the new instance waits until the running one ends.

`maxInstances: <n>` caps the instances on one target. `overflowPolicy` says what an
application at the cap does: `Reject` (default), `RefreshDuration`, `ReplaceOldest`.
`overflowPolicy` needs `maxInstances`.

```yaml
# effect_poison.yaml - up to 3 poisons at once; a 4th replaces the oldest
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Poison
duration: 6
period: 1
maxInstances: 3
overflowPolicy: ReplaceOldest
grantedTags: [State.Debuff.Poisoned]
modifiers: [{ attribute: Health, operation: Add, magnitude: -2 }]
```

## Tick at once

`period: { period: 1, executeOnApplication: true }` also ticks at application: `duration: 4`
then gives 5 ticks, at t = 0 to 4.

## Conditions on application

`applicationRequiredTags` (target must have all) and `applicationBlockedTags` (target must
have none) are tested once, at application. A failed application changes nothing. An immunity
is an `applicationBlockedTags` entry.

## Removing other effects

`removeEffectsWithTags: [State.Debuff]` removes, from the target, every other effect whose
`grantedTags` or `effectTags` match a listed tag or a tag under it. A cleanse is an instant
effect with only that field.

```yaml
# effect_cleanse.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Cleanse
removeEffectsWithTags: [State.Debuff]
```

## Follow-up at expiry

`expirationEffects` lists effects applied to the target when the effect runs out (not when
it is removed). Needs a `duration`.

```yaml
# effect_stun.yaml - stun, then 5 of stun immunity
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Stun
duration: 2
grantedTags:
  - State.Debuff.Stunned
applicationBlockedTags:
  - State.Immune.Stun
expirationEffects:
  - GE_StunImmunity
```

```yaml
# effect_stun_immunity.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_StunImmunity
duration: 5
grantedTags: [State.Immune.Stun]
```

## Magnitude read from an attribute

```yaml
# effect_drain.yaml - removes 10% of the caster's Mana from the target's Health
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Drain
modifiers:
  - attribute: Health
    operation: Add
    magnitude:
      type: AttributeBased
      backingAttribute: Mana
      source: Source
      coefficient: -0.1
```

`source: Source` reads the caster, `Target` the target. The result is
`(value + preMultiplyAdditive) * coefficient + postMultiplyAdditive`. It is read when the magnitude
is evaluated: at each tick, or live while a lasting modifier holds; `snapshot: true` reads it once, at application.

## Scaling with level

A curve document, and a magnitude that names it. The curve is linear between points and flat
outside them. The level is the ability's level for an effect the ability applies.

```yaml
# curve_damage.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/curve.json
name: DamageByLevel
points:
  - { in: 1, out: 10 }
  - { in: 10, out: 100 }
```

```yaml
# effect_scaled_hit.yaml
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_ScaledHit
modifiers:
  - attribute: Health
    operation: Add
    magnitude: { type: ScalableFloat, value: -1, curve: DamageByLevel }
```

## Lasting buffs and channels

A current value is `clamp((base + sum of Add) * product of channel factors + sum of AddPost)`;
an `Override` replaces the result, the highest priority winning. Every write to the base value
(an instant effect, a periodic tick) is clamped to the bounds after it.

A lasting modifier without `period` changes the current value only while the effect runs.
`Multiply` modifiers that share a `channel` add their bonuses: two `1.2` in one channel give
`1.4`; in different channels (or with no channel) they multiply: `1.44`.

```yaml
# effect_haste.yaml - until removed
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Haste
durationPolicy: Infinite
grantedTags:
  - State.Buff.Haste
modifiers:
  - attribute: Mana
    operation: Multiply
    magnitude: 1.2
    channel: Buffs
```
