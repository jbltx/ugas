---
'ugas': patch
---

[Changed] The `gameplay_controller` schema requires `Name`, which scene placements reference, and each field's description says whether it belongs to a configuration or to a snapshot (§4.6). `ActiveEffects` entries need only `EffectClass` (a startup effect in a configuration); the per-instance count is `InstanceCount`, `ExecutionPolicyState.QueueIndex` records a `RunInSequence` position, and durations are tick-time units. `ReplicationMode: None` is documented as a controller that does not replicate. **Breaking for authored controllers:** add `Name`; `Stacks` is `InstanceCount`; `StartTime` is removed.
