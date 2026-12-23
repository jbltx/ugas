---
name: ugas-author-card
description: Authors UGAS gameplay data as YAML - attributes, tags, effects, abilities, controllers.
---

Each document starts with `$schema: https://ugas.jbltx.com/<version>/schemas/<type>.json`. `<type>`: `attribute_set`, `gameplay_tag`, `gameplay_effect`, `gameplay_ability`, `gameplay_controller`. `<version>` is `latest` in `https://ugas.jbltx.com/versions.json`, leading `v` kept.

```yaml
$schema: https://ugas.jbltx.com/<version>/schemas/attribute_set.json
name: Vitals
attributes: [{ name: Health, defaultBaseValue: 100, min: 0 }, { name: Mana, defaultBaseValue: 50, min: 0 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_tag.json
tags: [State.Burning, Cooldown.Fireball]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_FireballDamage
modifiers: [{ attribute: Health, operation: Add, magnitude: -30 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_Burn
duration: 4
period: 1
grantedTags: [State.Burning]
modifiers: [{ attribute: Health, operation: Add, magnitude: -5 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_FireballCost
modifiers: [{ attribute: Mana, operation: Add, magnitude: -20 }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_effect.json
name: GE_FireballCooldown
duration: 3
grantedTags: [Cooldown.Fireball]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_ability.json
name: GA_Fireball
cost: GE_FireballCost
cooldown: GE_FireballCooldown
effects: [{ effect: GE_FireballDamage, target: Target }, { effect: GE_Burn, target: Target }]
---
$schema: https://ugas.jbltx.com/<version>/schemas/gameplay_controller.json
name: GC_Mage
attributeSets: [Vitals]
abilities: [GA_Fireball]
```

- `Multiply` is a factor: `1.5` is +50%.
- No `duration` = instant; `durationPolicy: Infinite` = until removed.
- Change over time needs `period`.
- Every name used must exist; every tag in the registry.
- Schemas are closed: never invent a field. A type's full schema is at its `$schema` URL.
- Quote strings containing `: `.
