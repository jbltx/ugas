---
'ugas': patch
---

[Added] `ugas-schema-author` simulator — execution policies, an instance cap, tag reference counts, and an importable event trace.

Three optional effect keys, all defaulting to today's behaviour:

- `execution_policy`: `RunInParallel` (default — every application is its own instance), `RunInSequence` (an application made while an instance is running is queued and starts the instant that one ends, with a fresh duration and period timer), or `RunInMerge` (one logical instance: its end becomes the later of the current end and now + the new duration; the period timer is not reset, nothing executes on application again, and modifiers and tags are held once). The instance key is the effect `name`.
- `max_instances`: an integer ≥ 1. At the cap a new `RunInParallel` or `RunInSequence` application fails; for `RunInSequence` queued applications count toward it.
- `granted_tags`: tags held while an instance is running, reference-counted across instances and effects. Rejected on an `Instant` effect, which has no lifetime to hold them for.

The `events` column gains `merge:`, `queued:` and `rejected:` entries beside `apply:`, `tick:` and `expire:`.

`run_trace(config, duration)` returns every event with the clamped Current Values, Base Values and tag counts after it, independent of any sampling step: `value_at(attribute, t)`, `values_at(t)`, `base_values_at(t)`, `tag_count(tag, t)`, `tag_counts_at(t)`, `tick_count(effect, until)` and `count(kind, effect, until)`. It is the entry point for a behavioural conformance runner; the module still imports nothing outside the standard library and PyYAML.

Not modelled: targets other than the single simulated controller, `Level` / `SetByCaller` / context carried by a merge, manual removal of an instance, and tag requirements gating application.
