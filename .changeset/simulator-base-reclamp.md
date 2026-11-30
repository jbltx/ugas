---
'ugas': patch
---

[Changed] `ugas-schema-author` simulator — a Base Value write now clamps the stored Base to the attribute's current bounds *before* applying the operation, then applies it, then clamps again (the §5.4 re-clamp rule). This applies at all three base-write sites: an `Instant` application, an execution on application, and a periodic execution.

Previously a Base could sit above its bound with nothing to bring it back. With `Health` bounded by `max: MaxHealth` (100), a +50 `MaxHealth` buff and a +50 heal leave the Health Base at 150; once the buff expires Health reads 100 but the Base is still 150, so a 30-point hit took 150 to 120 — which still reads 100. The hit was invisible. It is now 150 → 100 → 70.

Only the attributes a write targets are re-clamped, so a temporary `MaxHealth` *debuff* with no hit against Health still recovers in full when it expires. On a periodic effect a `Multiply` is a Current-Value modifier rather than a base write, so its target is not re-clamped by the execution.

A non-periodic `HasDuration` modifier is unchanged and now pinned by a test: `Add -10` with a duration and no `period` lowers the Current Value while active and returns at expiry, never touching the Base. A damage-over-time needs a `period`.
