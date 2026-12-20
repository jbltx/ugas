---
'ugas': patch
---

[Added] The core scenario format observes Gameplay Cue notifications (§12.4).

- **Inline effects list `GameplayCues`,** and a pack effect's `GameplayCues` is read, no longer ignored.
- **A trace has `cue` events.** Each one comes right after the effect event that caused it, with `effect`, `cue`, `type` (`Execute`, `Add` or `Remove`) and that event's `timeline`.
- **Two new checks.** `cues` lists the notifications in order, optionally for one cue tag. `active_cues` reads `GetActiveCues` at a moment and compares its entries whatever their order.
- **The reference implementation sends them.** It counts active instances per cue tag, and a restore sends nothing.
- **Series Q** adds ten scenarios: an Instant `Execute`, `Add` and `Remove` by the count, a periodic effect, a queue, a merge, a tag listed twice, a failed application, an explicit removal, and the first-active instance in `active_cues`.
- **§12.4 states two precisions.** A cue tag listed twice in one effect is notified once, and several notifications from one effect event follow the order of its `GameplayCues`; the order of the `GetActiveCues` entries is not specified.
