---
'ugas': patch
---

[Fixed] Spec §11.5 — a multi-entry `Inputs` array was defined only as a chord, which made the section's own `Look` example (`Mouse.Axis.X` + `Mouse.Axis.Y`) and every stick binding in the genre packs a chord that fires only while both axes are nonzero. The meaning of `Inputs` now depends on the bound Action's value type: for a `Digital` Action several entries are a chord; for an `Axis2D` / `Axis3D` Action the entries are the components of the value in declaration order (X, Y, Z), read independently, and the array holds either one single-axis entry per component or one entry naming an input that already reports a vector (e.g. `Gamepad.RightStick`). An `Axis1D` Action takes its value from a single entry. No authored mapping needs to change.
