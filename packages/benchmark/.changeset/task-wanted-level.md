---
"ugas-benchmark": minor
---

Add the wanted-level task, an open-world heat system: crimes raise heat from 0 to 3, each level cools down to the one below through `ExpirationEffects`, hiding clears all heat, a bribe priced by the level lowers it by one, and heat 2 and 3 deal damage. Nine hidden scenarios, ten broken solutions and two alternative designs. Acceptance and canary tests now also cover `tasks/<id>/alternatives/`, which must pass like the reference.
