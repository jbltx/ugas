---
'ugas': patch
---

[Added] `RemoveEffectsWithTags` on a Gameplay Effect: each successful application removes, from its target, the instances of other effects whose `GrantedTags` or `EffectTags` match a listed tag (§9.1).

- The application is made first, then the removals, as one operation; a failed application removes nothing.
- A `Cost` or `Cooldown` effect that lists it is an authoring error: the grant is refused (§8.3).
- Conformance: series W (`W01` to `W06`), engine scenarios `E122` and `E123`, and the reference simulator keys `remove_effects_with_tags` and `effect_tags`.
