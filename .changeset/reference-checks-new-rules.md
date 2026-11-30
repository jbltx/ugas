---
'ugas': patch
---

[Added] The reference checkers (`scripts/check_example_references.py` and `checkReferences` in `@ugas/spec`) check more, with a failing fixture for every rule. New: a scene placement's `Controller` names a controller; a region's `AppliedEffects` name effects; `EffectTags` and `ApplicationBlockedTags` are registered tags; `WaitAny` children are followed; an ability's `Cost` is Instant and its `Cooldown` is durational and grants a `Cooldown.*` tag; a controller lists an attribute under the set that declares it; entity names and tags are unique per kind; a document whose `$schema` names no entity schema is reported instead of skipped; a directory argument that does not exist fails. The shipped examples gain the two controllers the arena scene places, an attribute set, and a region-applied burn effect.
