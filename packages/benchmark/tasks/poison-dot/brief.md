My hero has 100 Health. Health can never go below 0 or above MaxHealth, which is 100.

Add a poison effect. It deals 8 damage every second for 10 seconds, and the first damage lands one second after the poison is applied. While poisoned, the hero has the tag `State.Debuff.Poisoned`. Poison stacks: each application runs on its own, with its own timer.

Use these names:

- attribute set `HeroAttributes`, with the attributes `Health` and `MaxHealth`
- effect `GE_Poison`
- controller `GC_Hero`

Write the entity files as YAML under `ugas/poison/entities/`, including the tag registry.
