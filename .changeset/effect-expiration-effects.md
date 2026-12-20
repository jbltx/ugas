---
'ugas': patch
---

[Added] `ExpirationEffects` on a `HasDuration` Gameplay Effect: the names of effects applied to its target when an instance expires, not when it is removed (§9.2).

- The expiry is complete first, with the execution due at it and a `RunInSequence` successor's start. Then each effect is applied in listed order, at the instance's level and with its instigator, or with none when it has none.
- Only the authority makes these applications (§13.7).
- The schema refuses the field on an `Instant` or `Infinite` effect. Documents without it behave as before.
- Conformance: series F (`F01` to `F06`), `S77`, engine scenario `E124`, the `expirations` key of a `missed` check, and the simulator key `expiration_effects`.

[Changed] The offline advance (§14.5) now returns two lists, `Executions` (missed executions) and `Expirations` (missed expirations, `MissedExpiration`), and makes none of the applications it lists. This changes the result of `AdvanceOfflineTime` for implementations.
