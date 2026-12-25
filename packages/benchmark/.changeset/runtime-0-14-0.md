---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.35 and grades with `@ugas/runtime` 0.14.0. Draft.35 adds short forms (a root `name` and `description` on a tag registry, a root `description` on other entities, the effect `duration` and `period` groups, and `SetName.AttributeName` at a modifier `attribute`); the grader accepts them the same as their long forms. Records made on earlier drafts stay readable and are kept apart by spec and runtime version.
