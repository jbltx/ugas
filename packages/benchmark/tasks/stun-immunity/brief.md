Build me the gameplay data for a small arena fighter with a stun, in one go, no questions. There is one kind of fighter.

- 100 MaxHealth and 100 MaxEnergy. Health starts full, Energy starts at 50. Health stays between 0 and MaxHealth, Energy between 0 and MaxEnergy.
- Fighters belong to teams; the arena places them and gives them their team, so leave position and team out of the data. Both abilities are used on a target and work on it only if it is an enemy (a fighter of another team). A fighter with no team is nobody's enemy.
- Strike ability: no cost and no cooldown. It removes 10 Health from the target at once.
- Stun ability: costs 20 Energy (a fighter with exactly 20 can use it), 3 second cooldown (tag `Cooldown.Ability.Stun`). It does no damage. It stuns the target for 2 seconds (tag `State.Stunned`), and gives it stun immunity for 4 seconds from the moment the stun lands (tag `State.StunImmune`), so the immunity lasts 2 seconds longer than the stun.
- A stunned fighter cannot use either of its abilities. A fighter that is only immune acts normally.
- A stun on an immune fighter does nothing to it: it is not stunned again, and neither its stun nor its immunity is renewed. Whether the caster still pays and starts its cooldown in that case is up to you.
- An ability that cannot be used spends nothing and does nothing.

Use these names:

- attribute set `FighterAttributes`, with the attributes `Health`, `MaxHealth`, `Energy` and `MaxEnergy`
- abilities `GA_Strike` and `GA_Stun`
- effects `GE_StrikeHit`, `GE_StunCost`, `GE_StunCooldown`, `GE_Stun` (the stun itself) and `GE_StunImmunity` (the immunity)
- controller `GC_Fighter`, which has both abilities

Write the entity files as YAML under `ugas/stun/entities/`, including the tag registry.
