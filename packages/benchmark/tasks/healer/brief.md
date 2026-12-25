Build me the gameplay data for a small healer in a team battle, in one go, no questions. There is one kind of unit.

- 100 MaxHealth and 10 Power. Health starts full and stays between 0 and MaxHealth.
- Units belong to teams; the arena places them and gives them their team, so leave position and team out of the data. Units of the same team are allies. A unit with no team is nobody's ally.
- Heal ability: no cost, 2 second cooldown (tag `Cooldown.Ability.Heal`). It is used on a target within 8 units of the healer, a distance of exactly 8 included. A heal on a target farther away is refused: no cooldown, nothing healed.
- The heal gives the target Health equal to twice the healer's Power, at once. It works only on the healer itself or an ally; on anyone else it heals nothing (whether the cooldown still starts then is up to you). It never raises Health above MaxHealth.
- Burn effect, applied to a unit by an enemy: it takes 5 Health every second for 6 seconds, the first damage one second after it lands, six times in all.

Use these names:

- attribute set `UnitAttributes`, with the attributes `Health`, `MaxHealth` and `Power`
- ability `GA_Heal`
- effects `GE_Heal`, `GE_HealCooldown` and `GE_Burn`
- controller `GC_Unit`, which has the ability

Write the entity files as YAML under `ugas/heal/entities/`, including the tag registry.
