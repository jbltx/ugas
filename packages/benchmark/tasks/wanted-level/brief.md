Build me the gameplay data for the heat system of a fugitive in an open-world crime game, in one go, no questions. Crimes draw heat, heat cools down step by step, and high heat hurts. The game places the fugitive, and when something happens it makes the fugitive use the matching ability on itself, so leave position and team out of the data.

- The fugitive starts with 100 `Health` and 0 `Cash`, and with no heat.
- Heat is a level from 0 to 3. At level 1 the fugitive has the tag `State.Heat.Level1`, at level 2 `State.Heat.Level2`, at level 3 `State.Heat.Level3`, and at level 0 none of them. It never has two of them at once.
- Cool-down: each level lasts a set time, 4 seconds at level 1, 5 seconds at level 2 and 6 seconds at level 3, counted from the moment the fugitive reached that level. When that time runs out, heat drops by exactly one level, and the lower level then lasts its own full time from that moment. So heat 3 left alone becomes heat 2 after 6 seconds, heat 1 after 5 more, and no heat after 4 more.
- Damage: at level 2 the fugitive loses 2 Health every second, and at level 3 it loses 5 Health every second. The first loss comes one second after reaching that level, and a loss due at the very moment the level runs out still happens. Leaving the level stops its damage at once. Levels 0 and 1 do no damage.
- Cue: the fugitive shows the looping cue `GameplayCue.Heat.Wanted` while it has any heat, and not at level 0.
- Crime: Cash gains 10 and heat rises by one level, which starts that level's full time. At level 3 a crime still pays, heat stays at 3, and its 6 seconds start again from that crime.
- Hide (in a safehouse): all heat is gone at once, and no lower level follows. Hiding with no heat can still be used and changes nothing.
- Bribe: costs 15 Cash for each level of heat held, so 15 at level 1, 30 at level 2 and 45 at level 3. Heat drops by one level, and the lower level lasts its own full time from the bribe. It cannot be used with no heat or with less Cash than its price.
- An ability that cannot be used changes nothing. Each tag named here is held at most once.

Use these names:

- attribute set `FugitiveAttributes` with `Health` and `Cash`; you may add other attributes of your own
- abilities `GA_Crime`, `GA_Hide` and `GA_Bribe`
- controller `GC_Fugitive`, which has all three abilities

Write the entity files as YAML under `ugas/wanted/entities/`, including the tag registry.
