---
'ugas': patch
---

[Fixed] Schema requirements that were documented but not enforced. `gameplay_tag` requires `Tags`. An effect's `GrantedAbilities[]` requires `AbilityClass` and `Executions[]` requires `CalculatorClass`. A static `Duration` or `Area.Radius` must be positive. An input `Binding` needs exactly one of `Inputs` / `CompositeInputs`. A scene `Position` has 3 items, a `Rotation` 4, and a `SpawnPoint` requires `Position`. A `Custom` input modifier requires `Params.CalculatorClass`. The `HasDuration` → `Duration` requirement no longer fires on a document that is missing `DurationPolicy` altogether.
