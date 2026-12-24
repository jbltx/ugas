Build me the gameplay data for a small arena fighter with a damage shield, in one go, no questions. There is one kind of fighter.

- 100 MaxHealth. Health starts full and stays between 0 and MaxHealth.
- A `Power` attribute, 30 by default. The arena may give a fighter another Power.
- A `Shield` attribute: the shield points left. It starts at 0 and is never below 0.
- Fighters belong to teams; the arena places them and gives them their team, so leave position and team out of the data. A fighter of another team is an enemy; a fighter with no team is nobody's enemy.
- Bolt ability: no cost and no cooldown, used on a target, works only on an enemy. It deals damage equal to the caster's Power at once. The shield takes the damage first; only what the shield cannot take comes off Health. A bolt equal to the shield left empties the shield and leaves Health untouched.
- Ward ability: no cost and no cooldown, used on the fighter itself. It sets the fighter's shield to 60 points for 5 seconds. When the 5 seconds end, any points left are lost (Shield goes back to 0).
- Casting the ward again while a ward is up refreshes it: the shield goes back to 60 points (it does not add up) and the 5 seconds start again from the new cast.

The damage split is done by an engine calculation the game provides; do not reproduce it with modifiers. The bolt's hit effect must call it with `executions: [{ calculatorClass: ExecCalc_ShieldAbsorb }]`. Its contract:

- It reads the source's (the caster's) `Power` and the target's `Shield`, both at the moment it runs.
- It returns two Base Value writes on the target, in this order: `Add Shield -absorbed`, then `Add Health -(Power - absorbed)`, where `absorbed = min(max(Shield, 0), max(Power, 0))`.
- It does nothing else: it does not know about the ward or its duration.

Use these names:

- attribute set `FighterAttributes`, with the attributes `Health`, `MaxHealth`, `Power` and `Shield` (add others if you need them)
- abilities `GA_Bolt` and `GA_Ward`
- effect `GE_BoltHit`, the bolt's hit, which calls the calculation
- controller `GC_Fighter`, which has both abilities

Write the entity files as YAML under `ugas/ward/entities/`, including the tag registry.
