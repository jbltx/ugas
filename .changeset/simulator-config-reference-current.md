---
'ugas': patch
---

[Changed] `ugas-schema-author` skill — `references/simulation-config.md` now describes the simulator as it is. Rewritten around what a reader needs: the effect keys in one table (including `execution_policy`, `max_instances`, `granted_tags`, `priority`, the application tag tests and `remove_at`), required `duration_policy` and `duration`, what each operation does on a non-periodic, Instant and periodic effect, the timing rules (execution `n` at `start + n × period`, the execution due at expiry, the order of events at one instant), the three-step Base Value write and its two consequences, execution policies and tag counts, the event kinds (`merge`, `queued`, `rejected`, `remove`), library use through `run_trace`, and a single list of what is rejected (NaN and infinities, non-boolean flags, unknown keys). The worked example's numbers are stated and checked against the simulator.
