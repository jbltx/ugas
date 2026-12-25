Build me the gameplay data for the hero of a side-scrolling platformer with power-ups, in one go, no questions. The level places the hero, and when the hero touches a pickup or a hazard, the level makes the hero use the matching ability on itself.

- The hero starts with 3 Lives. Lives never go below 0.
- The hero has a form: small (at the start), big or blaster. The form shows in its tags: a small hero has neither `Form.Big` nor `Form.Blaster`, a big hero has `Form.Big` only, a blaster hero has both.
- Growth pickup: makes a small hero big. On a big or blaster hero it does nothing.
- Blaster pickup: makes a small or big hero a blaster hero. On a blaster hero it does nothing.
- Hazard hit: a blaster hero becomes big, a big hero becomes small, and a small hero loses 1 Life. After a hit, the hero has 2 seconds of grace during which further hits do nothing.
- Star pickup: the hero is invincible for 6 seconds (tag `State.Invincible`). While invincible, hits do nothing and start no grace. A star picked up while invincible starts the 6 seconds again.
- Shot ability: only a blaster hero can use it, with a 0.5 second cooldown (tag `Cooldown.Ability.Shot`). It needs no target.
- Pickups work the same during grace and while invincible. An ability that cannot be used does nothing.
- Each tag named here is held at most once.

Use these names:

- attribute set `HeroAttributes`, with the attribute `Lives`
- abilities `GA_PickupGrowth`, `GA_PickupBlaster`, `GA_PickupStar`, `GA_HazardHit` and `GA_Shot`
- controller `GC_Hero`, which has all five abilities

Write the entity files as YAML under `ugas/hero/entities/`, including the tag registry.
