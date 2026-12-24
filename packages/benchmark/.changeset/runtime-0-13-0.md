---
"ugas-benchmark": major
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.34 and grades with `@ugas/runtime` 0.13.0. In draft.34 a `Multiply` modifier magnitude is a factor (`1.5` is x1.5) where it was a signed bonus (`0.5` was +50%). Every task's data was converted with the spec's own `ugas-migrate multiply` tool, so each game behaves exactly as before. Records made on earlier drafts stay readable and are kept apart by spec and runtime version.
