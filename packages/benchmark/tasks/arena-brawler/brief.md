Build me the gameplay data for a small arena brawler, in one go, no questions. There is one kind of fighter.

- 100 MaxHealth and 100 MaxStamina, both starting full. Health stays between 0 and MaxHealth, Stamina between 0 and MaxStamina. MoveSpeed is 400.
- A fighter always has the tag `State.Alive`.
- Stamina comes back by 10 every second for the whole fight, from the start, the first 10 one second in.
- Dash ability: costs 25 Stamina, 2 second cooldown (tag `Cooldown.Ability.Dash`). It gives +100% MoveSpeed for half a second, with the tag `State.Dashing`.
- Guard ability: costs 10 Stamina, 5 second cooldown (tag `Cooldown.Ability.Guard`). The guard lasts 3 seconds, with the tag `State.Guarding` and -50% MoveSpeed.
- A hit removes 20 Health at once.
- A stagger lasts 1.5 seconds and gives the tag `State.Debuff.Staggered`. It cannot land on a fighter who is guarding: it fails and changes nothing.

Use these names:

- attribute set `FighterAttributes`, with the attributes `Health`, `MaxHealth`, `Stamina`, `MaxStamina` and `MoveSpeed`
- abilities `GA_Dash` and `GA_Guard`
- effects `GE_StaminaRegen`, `GE_DashCost`, `GE_DashCooldown`, `GE_DashSpeed`, `GE_GuardCost`, `GE_GuardCooldown`, `GE_Guard`, `GE_Hit` and `GE_Stagger`
- controller `GC_Fighter`, which has both abilities

Write the entity files as YAML under `ugas/arena/entities/`, including the tag registry.
