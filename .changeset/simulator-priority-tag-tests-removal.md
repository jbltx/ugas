---
'ugas': patch
---

[Added] `ugas-schema-author` simulator — four small capabilities the core conformance corpus needs to express its scenarios honestly, each with regression cases and mutations:

- `priority` on an effect. Competing `Override` modifiers are resolved as §5.3 says: the highest `Priority` wins and the most recently applied wins a tie. Until now the last applied always won, so a later low-priority Slow displaced an earlier high-priority Freeze.
- `application_required_tags` / `application_blocked_tags` (§9.1): tested when the effect is applied, before anything else and for every policy including `Instant`, with hierarchical `MatchesTag` semantics. A failed application is a `rejected` event and changes nothing. The tests are not repeated while the effect is active.
- `remove_at`: explicit removal of the instance an application refers to — what an ability's `RemoveEffectFromOwner` cleanup task or a region exit does. It ends a running instance exactly as expiry does (starting the next `RunInSequence` instance), removes the existing instance when the application merged, and takes a still-queued application out of its queue. New event kind `remove`. At one instant a removal runs after the applications and before the executions and expiries due then; the specification orders the other three (§9.3 rule 4) but not this one.
- `Trace.after_application(index)` and `TraceEvent.application`: the state right after one `effects` entry was applied, before anything else due at the same instant.

`priority`, `applicationrequiredtags` and `applicationblockedtags` are no longer reported as fields the format does not model.
