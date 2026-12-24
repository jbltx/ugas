Build me the gameplay data for the survivor of a block-building survival game, in one go, no questions. There is no combat: the survivor eats, gathers wood and stone, crafts a tool, builds a campfire and lives through the night. The game places the survivor, and when something happens it makes the survivor use the matching ability on itself, so leave position and team out of the data.

- The survivor starts with 50 `Health`, 60 `Hunger`, 100 `Stamina`, 0 `Wood`, 0 `Stone`, 2 `Food` and 0 `Durability`, and without a tool. Health, Hunger and Stamina never go above 100, and Hunger never goes below 0.
- The clock: every 2 seconds, counted from the start (at 2, 4, 6 and so on), Hunger falls by 2, or by 4 at night, and Health rises by 3 while a campfire burns, otherwise by 1 by day and by 0 at night. Every second, counted from the start (at 1, 2, 3 and so on), Stamina rises by 5, except that it rises by 0 while sprinting and during the 3 seconds after each chop or mine; another chop or mine in that time starts the 3 seconds again.
- Eat: costs 1 Food and cannot be used without Food. Hunger rises by 20, or by 35 while a campfire burns.
- Chop: costs 10 Stamina and cannot be used with less. Wood gains 2. It cannot be used while sprinting.
- Mine: needs a tool (`State.HoldingTool`). Costs 15 Stamina and 1 Durability, and cannot be used with less of either. Stone gains 1. It cannot be used while sprinting.
- Sprint: costs 10 Stamina and cannot be used with less. The survivor has `State.Sprinting` for 4 seconds. It cannot be used while sprinting or at night.
- Craft tool: costs 3 Wood and 2 Stone, and cannot be used with less of either. The survivor gets `State.HoldingTool` and Durability becomes 5. Crafting while already holding a tool repairs it: Durability is 5 again, and the survivor still holds one tool.
- Build campfire: costs 4 Wood and cannot be used with less. A campfire burns for 10 seconds, with `State.CampfireLit`. It cannot be built while one burns.
- Nightfall: the survivor gets `State.Night` until daybreak. It cannot be used at night. Daybreak: only at night; the survivor loses `State.Night`.
- An ability that cannot be used changes nothing. Each tag named here is held at most once.

Use these names:

- attribute set `SurvivorAttributes` with `Health`, `Hunger`, `Stamina`, `Wood`, `Stone`, `Food` and `Durability`; you may add other attributes of your own
- abilities `GA_Eat`, `GA_Chop`, `GA_Mine`, `GA_Sprint`, `GA_CraftTool`, `GA_BuildCampfire`, `GA_Nightfall` and `GA_Daybreak`
- controller `GC_Survivor`, which has all eight abilities

Write the entity files as YAML under `ugas/survival/entities/`, including the tag registry.
