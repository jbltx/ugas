---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.36 and grades with `@ugas/runtime` 0.15.0. Draft.36 adds short forms (a root `id` for `name`, an attribute `default` for `defaultBaseValue`, attributes as a mapping, a controller `attributeSets` entry with `set` and `initial`, a tag entry `name` for `tag`, and modifier `op: add`); the grader accepts them the same as their long forms. Records made on earlier drafts stay readable and are kept apart by spec and runtime version.
