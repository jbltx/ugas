---
'ugas': patch
---

[Added] The conformance scenario format writes an area application: an effect with `Area`, inline or a pack's, is applied by an `apply` entry that may supply an `origin` (the `WorldOrigin`), and its `application` check is `made` with its `targets` in order, each a known controller listed once with what its application did, or `rejected` when it is not made.

[Added] An inline placement may have a `Rotation`, the orientation of its anchor. A scenario with one has no `save`, and the round-trip pass skips it.

[Added] The `unload` entry unloads the scenario's scene. A second `unload` of a scene that is not loaded does nothing and has no event. The runner enforces its writing rules, the round-trip pass inserts no save at or after an `unload`, and the README says what a driver does for a world load after it.

[Added] The runner checks the order of an `unload` in every trace, with no reference run: its events are contiguous, the destructions come before the exits, and its one `unloaded` event is the last of them.

[Changed] The old rule for an entry of an effect with `Area` (it had no `id`) is gone: an area entry may have an `id`, which its `application` check names.

[Changed] When the runner reads a world save, an entry with `Controller` is created from it, also when the scene has a placement of its `InstanceId` (§14.6 rule 2). A reported world save still writes neither `Controller` nor `Team` on an entry that is a placement.
