---
'ugas': patch
---

[Fixed] Six prediction and async-validation gaps found by the Kepler implementation ([jbltx/kepler#575](https://github.com/jbltx/kepler/pull/575), [jbltx/kepler#595](https://github.com/jbltx/kepler/pull/595)).

- **Ranks after a replay (§13.8.5).** A replayed instance becomes active when the replay makes it, so §9.3 rule 4 ranks it after every instance the client then holds, on any GC. It does not take back the place its first prediction gave it: the authority has not made it yet and will rank it after everything active at that time.
- **`CheckpointFrame` beyond the client (§13.8.6).** A `CheckpointFrame` above the client's frame count names a step the client never took: the update is invalid and triggers resynchronization.
- **`IncludedBases` naming an unallocated Base (§13.8.6).** The update is invalid and triggers resynchronization. A listed Base at or below the watermark is ignored.
- **A repeated outcome below the watermark (§13.8.6).** It is ignored whatever result it carries: the identity is retired and the client compares nothing with it. Above the watermark a different result is still a changed terminal outcome.
- **Timeouts on several GCs (§8.8.1).** Equal deadlines are delivered in the order the attempts entered `PendingConfirmation`, as one order across all the GCs, not GC by GC.
- **A pending attempt's stream (§8.8.1).** A pending attempt holds no stream. It takes one at Commit: the stream of its (`Seed`, `Sub`) when it has a `PredictionKey`, so a predicted attempt draws what the client drew, else a derived seed from the controller stream at the start of its Commit, in commit order.
- **Conformance.** Behavior `N9-checkpoint-beyond-client-frame`, `N9-included-unallocated-base` and `N9-retired-outcome-ignored`, with the new error `checkpoint frame beyond client frame`. The Python reference checks both new refusals.
