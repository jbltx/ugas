---
'ugas': patch
---

[Added] The conformance scenario format writes an area application: an inline effect may declare `Area` with the entity schema's fields, an `apply` entry of it may supply an `origin` (the `WorldOrigin`), and its `application` check is `made` with its `targets` in order, each with what its application did, or `rejected` when it is not made.

[Added] An inline placement may have a `Rotation`, the orientation of its anchor. A scenario with one has no `save`, and the round-trip pass skips it.

[Added] The `unload` entry unloads the scenario's scene. The runner enforces its writing rules, a trace ends it with one `unloaded` event after the destructions and exits, and the README says what a driver does for a world load after it.
