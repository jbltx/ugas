---
'ugas': patch
---

[Changed] §9.4.2 states when and how magnitudes are evaluated. `AttributeBased.Source` defaults to `Source` (the instigator). On a durational, non-periodic modifier an `AttributeBased` magnitude is live; `Snapshot: true` captures it at application. A `ScalableFloat` with both `Value` and `Curve` is `Value × Curve(x)`; `CurveInput: Level` is the only defined input, and curves are linearly interpolated with clamped ends. A missing `SetByCaller` key fails the application. **Breaking for authored attribute sets:** the `DerivedFrom: Expression` form shown in §6.4 was never in the schema and is removed from the spec; a derived attribute is an Infinite effect with an `AttributeBased` modifier.
