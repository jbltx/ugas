Build me the gameplay data for a small team battle, in one go, no questions. There is one kind of hero.

- 100 MaxHealth and 100 MaxEnergy. Health starts full, Energy starts at 50. Health stays between 0 and MaxHealth, Energy between 0 and MaxEnergy.
- Heroes stand in an arena and belong to teams. The arena places them and gives them their team, so leave position and team out of the data. Heroes of another team are enemies. A hero with no team is nobody's enemy.
- Blast ability: costs 40 Energy (a hero with exactly 40 can cast it), 5 second cooldown (tag `Cooldown.Ability.Blast`). It is cast without a target and hits the enemies within 5 units of the caster, a distance of exactly 5 included: each loses 30 Health at once. It hits at most 3 enemies, the nearest ones. The caster and its allies are never hit.
- A blast that cannot be cast spends nothing and hits nobody.

Use these names:

- attribute set `HeroAttributes`, with the attributes `Health`, `MaxHealth`, `Energy` and `MaxEnergy`
- ability `GA_Blast`
- effects `GE_BlastCost`, `GE_BlastCooldown` and `GE_BlastHit`
- controller `GC_Hero`, which has the ability

Write the entity files as YAML under `ugas/blast/entities/`, including the tag registry.
