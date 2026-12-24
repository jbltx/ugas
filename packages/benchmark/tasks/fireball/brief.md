My mage has 100 Health of 100 MaxHealth, and 100 Mana of 100 MaxMana. Health stays between 0 and MaxHealth, Mana between 0 and MaxMana.

Give the mage a Fireball ability. It costs 30 Mana and has a 4 second cooldown, during which the mage has the tag `Cooldown.Ability.Fireball`. Its hit removes 40 Health at once from whoever it lands on.

Use these names:

- attribute set `MageAttributes`, with the attributes `Health`, `MaxHealth`, `Mana` and `MaxMana`
- ability `GA_Fireball`
- effects `GE_FireballCost`, `GE_FireballCooldown` and `GE_FireballDamage`
- controller `GC_Mage`, which has the ability

Write the entity files as YAML under `ugas/fireball/entities/`, including the tag registry.
