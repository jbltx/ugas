Build me the gameplay data for a small combo fighter, in one go, no questions. There is one kind of fighter.

- 100 MaxHealth and 100 MaxEnergy. Health starts full, Energy starts at 50. Health stays between 0 and MaxHealth, Energy between 0 and MaxEnergy.
- Fighters belong to teams; the arena places them and gives them their team, so leave position and team out of the data. Both abilities are used on a target and hit it only if it is an enemy (a fighter of another team).
- Opener ability: no cost and no cooldown of its own. It removes 10 Health from the target at once and opens a combo window on the fighter for 2 seconds, with the tag `State.ComboWindow`.
- Finisher ability: it can only be used while the combo window is open. It costs 30 Energy (a fighter with exactly 30 can use it), and its cooldown lasts 4 seconds (tag `Cooldown.Ability.Finisher`). It removes 40 Health from the target at once and closes the combo window.
- The opener cannot be used while the finisher is on cooldown.
- An ability that cannot be used spends nothing and hits nothing.

Use these names:

- attribute set `FighterAttributes`, with the attributes `Health`, `MaxHealth`, `Energy` and `MaxEnergy`
- abilities `GA_Opener` and `GA_Finisher`
- effects `GE_OpenerHit`, `GE_FinisherCost`, `GE_FinisherCooldown` and `GE_FinisherHit`
- controller `GC_Fighter`, which has both abilities

Write the entity files as YAML under `ugas/combo/entities/`, including the tag registry.
