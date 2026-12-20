---
'ugas': patch
---

[Added] `OverflowPolicy` on a Gameplay Effect says what an application at its `MaxInstances` does (§9.6):

- `Reject` (the default) fails it, as before.
- `RefreshDuration` makes no instance and moves the end of every running instance to the later of its end and now plus the new duration.
- `ReplaceOldest` makes the new instance, then removes the oldest one. Under `RunInParallel` no tag or cue count reaches zero on the way.
- The schema requires `MaxInstances` with `OverflowPolicy`. Documents without the field behave as before.
- Conformance: the `refreshed` outcome and event, the simulator key `overflow_policy`, and scenarios `X24` to `X30` and `H16`.
