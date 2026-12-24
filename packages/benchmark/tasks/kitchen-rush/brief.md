Build me the gameplay data for a small co-op cooking game, in one go, no questions. There is no combat: cooks work pots, a chopping board and a serving pass against the clock. The kitchen places everything, so leave position and team out of the data.

- A pot has `Progress`, starting at 0, and shows its state with tags: `State.Cooking`, `State.Cooked` or `State.Burnt`. A raw pot has none of them. The pot has its own abilities; a cook at the pot triggers them.
- Start cooking: only on a raw pot. The pot cooks for 4 seconds with `State.Cooking`, and its Progress rises by 25 every second, the first one second after the start. At the end it has Progress 100, loses `State.Cooking` and gets `State.Cooked`.
- A cooked pot left on the stove for 5 seconds burns: it loses `State.Cooked` and keeps `State.Burnt` for good. A burnt pot cannot be cooked, taken off or served.
- Take off: only on a cooked pot. It stays cooked and no longer burns.
- Serve: only on a cooked pot, whether it is on the stove or taken off. It is used on the serving pass, which gains 20 `Score`, starting at 0. The pot becomes raw again with Progress 0, does not burn, and can be cooked again.
- A cook has 100 `MoveSpeed`.
- Chop: used on a board, which gains 1 `Chopped`, starting at 0. Cooldown 0.5 seconds for that cook (tag `Cooldown.Ability.Chop`); other cooks can chop meanwhile.
- Pick up gives the cook `State.Carrying`; put down removes it. A cook cannot pick up while carrying, cannot put down when not carrying, and cannot chop while carrying.
- Dash: MoveSpeed is 50% higher for 2 seconds. Cooldown 5 seconds (tag `Cooldown.Ability.Dash`).
- An ability that cannot be used changes nothing.

Use these names:

- attribute sets `CookAttributes` with `MoveSpeed`, `PotAttributes` with `Progress`, `BoardAttributes` with `Chopped` and `PassAttributes` with `Score`
- pot abilities `GA_StartCooking`, `GA_TakeOff` and `GA_Serve`
- cook abilities `GA_Chop`, `GA_PickUp`, `GA_PutDown` and `GA_Dash`
- controllers `GC_Pot` and `GC_Cook`, which have their abilities, and `GC_Board` and `GC_Pass`, which have none

Write the entity files as YAML under `ugas/kitchen/entities/`, including the tag registry.
