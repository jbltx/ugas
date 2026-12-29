---
'ugas': patch
---

[Added] §11.4 catalogues an `XR` device family, from the OpenXR controller interaction profiles ([jbltx/kepler#436](https://github.com/jbltx/kepler/pull/436)).

Kepler had to bind XR controllers as `Custom` inputs of a device named `XR`. A Mapping written that way binds nothing in another runtime.

- 22 names, 11 per hand, `Left` and `Right` as on the gamepad: `XR.LeftTrigger`, `XR.LeftTriggerTouch`, `XR.LeftGrip`, `XR.LeftStick` (2D) with `.X` and `.Y`, `XR.LeftStickPress`, `XR.LeftStickTouch`, `XR.LeftPrimaryButton`, `XR.LeftSecondaryButton`, `XR.LeftMenu`, and the same for `Right`.
- The input mapping schema adds `XR` to the device enum and an `XRInput` list. `scripts/check_device_inputs.py` checks it against §11.4. The reference checkers know `XR.LeftStick` and `XR.RightStick` as vector inputs.
- Hand and head poses are not catalogued: no Action value type holds an orientation. A host gives a tracked pose to the GC as its anchor (§17.1).

Additive: every Mapping that validated before still validates.
