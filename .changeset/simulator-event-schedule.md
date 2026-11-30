---
'ugas': patch
---

[Fixed] `ugas-schema-author` simulator — results no longer depend on `--timestep` or on the order effects are listed in. The run was a loop over sample steps: within one step every pending application ran first (in list order), then each effect's backlog of periodic executions, then expiries. At a coarse step that reorders events that are seconds apart — an `Override` at t=0.9 was applied *before* the ticks at t=0.3 and t=0.6 when sampling at `--timestep 1`, giving a different Health than the same config at `--timestep 0.1`. Periodic executions were also scheduled by repeatedly adding the period, so the error grew with every tick: a period of 1/60 over one second could gain or lose the execution at the boundary.

The simulator is now event-driven. Every application, periodic execution and expiry is an event at an absolute time, processed in one global chronological order; `--timestep` only chooses the instants at which rows are sampled.

- Periodic execution `n` fires at `apply_at + n × period`, computed directly. A period of 1/60 over 1 s yields exactly 60 executions.
- An execution due exactly at expiry runs before the effect is removed: a 10 s effect with a 1 s period and no execution on application executes 10 times.
- Events at one instant run in a fixed order: applications (in list order), then periodic executions, then expiries — the last two in the order the effects were applied.
- A coarse row lists every event since the previous row, in the order they ran.
- A run that would process more than five million events or rows stops with an error instead of grinding.

Configs whose events all fall on the sample grid produce the same numbers as before. Configs sampled more coarsely than their events now report the values the fine-grained run always gave.
