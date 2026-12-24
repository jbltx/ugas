---
'ugas': patch
---

[Added] A Gameplay Ability may declare a root `target`, one of the six §17.2 affiliations (`Any`, `Allied`, `Hostile`, `Neutral`, `SelfOnly`, `ExcludeSelf`). The `affiliation` of an `ApplyEffectToTarget` or `ApplyEffectToActorsInRadius` task is its own param when written, else the ability's `target`, else `ExcludeSelf`, so a short `effects` entry with `target: Target` can now reach allies and the caster; an effect's `area.affiliation` does not inherit it. A new activation check, Target (§8.3 check 9, after Range), refuses an activation whose named target does not match the ability's `target`, with nothing paid; it is a failure of its own, distinct from Range.
