---
'ugas': patch
---

[Added] `id` is another spelling of a document's root `name` (§1.3), on every authored type whose root has one: a document writes one of the two, not both. `default`, `base` and `initial` are other spellings of an Attribute's `defaultBaseValue` (§5.7): an Attribute writes exactly one of the four. `longForm` writes `name` and `defaultBaseValue`, and the reference check, the core runner and the authoring-evals grader read the new spellings.
