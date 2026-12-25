Build me the gameplay data for a small mage duel, in one go, no questions. There is one kind of mage.

- 100 MaxHealth and 100 MaxMana. Health starts full, Mana starts at 50. Health stays between 0 and MaxHealth, Mana between 0 and MaxMana. SpellPower is 20 and MoveSpeed is 300.
- A mage always has the tag `Class.Mage`.
- Mana comes back by 5 every second for the whole duel, from the start, the first 5 one second in.
- Fireball ability: costs 30 Mana, 3 second cooldown (tag `Cooldown.Ability.Fireball`). Its hit removes 25 Health at once.
- Mend ability: costs 20 Mana, 8 second cooldown (tag `Cooldown.Ability.Mend`). It heals 10 Health the moment it lands, then 10 more every second: 4 heals in all, and it is over with the fourth.
- Burn: 5 damage every second for 4 seconds, the first one second after it lands. Tag `State.Debuff.Burning`. It never stacks: a second burn only keeps the fire going until 4 seconds after the newest one, without restarting the damage rhythm.
- Chill: for 5 seconds MoveSpeed is exactly 100. Tag `State.Debuff.Chilled`.
- Freeze: for 2 seconds MoveSpeed is exactly 0. Tag `State.Debuff.Frozen`. Against chill, freeze wins, whichever of the two landed first.
- Staff: +10 SpellPower for as long as it is held.
- Focus: +50% SpellPower for 6 seconds. The percentage counts the staff.
- Inspiration: +5 SpellPower for 6 seconds, on top of everything else: no percentage ever scales it.
- Barrier: lasts 4 seconds, tag `State.Buff.Barrier`. No debuff (burn, chill, freeze) can land on a mage with a barrier: it fails and changes nothing. A debuff that is already on stays and keeps working.
- Shatter: removes 25 Health at once. It only lands on a mage that has at least one debuff, whichever it is. More debuffs will come under `State.Debuff`, and Shatter must work with them without being edited.

Use these names:

- attribute set `MageAttributes`, with the attributes `Health`, `MaxHealth`, `Mana`, `MaxMana`, `SpellPower` and `MoveSpeed`
- abilities `GA_Fireball` and `GA_Mend`
- effects `GE_ManaRegen`, `GE_FireballCost`, `GE_FireballCooldown`, `GE_FireballHit`, `GE_MendCost`, `GE_MendCooldown`, `GE_Mend`, `GE_Burn`, `GE_Chill`, `GE_Freeze`, `GE_Staff`, `GE_Focus`, `GE_Inspiration`, `GE_Barrier` and `GE_Shatter`
- controller `GC_Mage`, which has both abilities

Write the entity files as YAML under `ugas/duel/entities/`, including the tag registry.
