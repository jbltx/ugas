---
'ugas': patch
---

[Added] Schema fields for the runtime semantics of §8–§10 and §17.4. Effects: `EffectTags`, `ApplicationBlockedTags`, `MaxInstances`, `Snapshot` on an `AttributeBased` magnitude, `CurveInput` limited to `Level`; `GrantedTags` on an `Instant` effect is rejected. Abilities: `Instancing`, and each core task type (§10.8) validates its `Params`, including `WaitAny` children; presentation and extension task types keep free-form `Params`. Scene regions: `AppliedEffects`, with `AppliedEffects` or `GrantedTags` required. **Breaking for authored abilities:** `BlockedByTags` is removed (use `ActivationBlockedTags`), and core tasks accept only their §10.8 keys — `WaitInputRelease` needs `InputID`, and ad-hoc filters such as `RequireTag` or `IgnoreTargetsWithTag` become `RequireTags` / `ExcludeTags` / `Affiliation`.
