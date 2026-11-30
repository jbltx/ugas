---
'ugas': patch
---

[Changed] Every tag a Gameplay Controller owns is held by an active Effect (§3.1, §9.7). A controller's `OwnedTags`, a scene placement's `StartupTags` and a region's `GrantedTags` are defined as runtime-generated Infinite effects, like an ability's `ActivationOwnedTags`, and are never serialized. Regions (§17.4) apply Effects: a region gains `AppliedEffects`, applied on entry and removed on exit, and must declare `AppliedEffects`, `GrantedTags` or both. The former §17.4 rule 4, which had an Effect expire when a tag it was "gated on" disappeared, is removed: `ApplicationRequiredTags` is an application-time test and nothing re-evaluates it. **Breaking for authored effects:** `GrantedTags` on an `Instant` effect is invalid, because an Instant effect is never active.
