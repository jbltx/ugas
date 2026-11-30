---
'ugas': patch
---

[Fixed] Spec §14 — the persistence chapter now defines everything it uses and no longer contradicts itself.

- `SerializedAttributeSet` (`Name`, `Attributes[]` of `Name` / `BaseValue` / optional debug `CurrentValue`), `SerializedAbilityGrant` (`AbilityClass`, `Level`, optional `InputID` and `Handle`) and `ExecutionPolicyState` (`QueueIndex`, `RunInSequence` only) are defined; the separate `SequenceQueueState` and `MergeState` structs are gone.
- A snapshot contains attribute Base Values, active effects and granted abilities, and nothing else is authoritative. Owned tags are never serialized as independent state — the "MUST contain tag grant counts" row contradicted "MUST NOT serialize" — and a snapshot has no tag field.
- Runtime-generated effects are never serialized: the `ActivationOwnedTags` effect of an active ability (§8.1) and the Infinite effects generated from a controller's `OwnedTags`, a placement's `StartupTags` and overlapped scene regions. They are regenerated from config, placement and region overlap on load (new restoration step 4).
- One record describes one effect instance. `InstanceCount` is an optional compaction for identical instances (absent means 1). `InstigatorGC` is optional, as §14.3.2 already implied; an Infinite record still needs `InstigatorGC` or `SourceAbility`. `CapturedAttributes` is stored only for `AttributeBased` magnitudes declared `Snapshot: true`; live magnitudes are recomputed.
- Durations (`RemainingDuration`, `PeriodElapsed`) are in tick-time units (§9.2 note), not "seconds".
- Restoration suppresses cues, callbacks, `ExecuteOnApplication` and Instant re-application, as §13.8.3 does for prediction checkpoints; looping cues are started from the restored state afterwards. Stored Base Values are restored verbatim, without clamping.
- The offline-advance pseudo-code took wall-clock time as a duration, kept expired records (its `continue` removed nothing), let `PeriodElapsed` exceed the period and ignored sequence queues. It now takes an elapsed amount in tick-time units, drops expired records, carries leftover time down a `RunInSequence` queue, keeps `PeriodElapsed` below the period and returns the missed periodic executions in chronological order.

Effects designed to persist are identified as effects whose `EffectTags` contain `Gameplay.Effect.Persistent`.
