---
'@ugas/runtime': patch
---

[Added] The input router reads the `XR` device inputs of §11.4 once the pinned `@ugas/spec` has them. `XR.LeftStick` and `XR.RightStick` report a 2D vector. Until then `XR` inputs are refused as before.
