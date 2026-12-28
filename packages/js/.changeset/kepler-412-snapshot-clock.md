---
'@ugas/runtime': minor
---

[Added] `world.load(save, { expectedTime })`: the host's own count of tick time for the save, such as a world tick it keeps beside it. A save whose `time` is not that time is refused with `clock-mismatch` (§14.6), since the next `advance` would run every execution due in the gap. `WorldLoadOptions` is exported.

[Fixed] A load refuses a running periodic record whose activation time (`clock − periodElapsed − executionCount × period`), or the clock, is so far from zero that the time resolution there is not below its period (`clock-mismatch`, §14.3.3). Its due times used to fall behind the clock, and the next advance ran an unbounded catch-up. `SaveRefusalReason` gains `clock-mismatch`. An advance (`advanceSnapshot`, `advanceWorldSave`, `world.load` with `elapsed`) also refuses a periodic record whose run would end at a clock where the time resolution is not below its period, instead of never returning.

[Fixed] The runtime no longer writes a save its own load refuses (§14.2, §14.3.3). `applyEffect` rejects a periodic effect whose period the time resolution at the current clock does not exceed (§9.1 test 6), and `wouldAccept` says so. `captureController` and `world.save` throw `capture-outside-window`, before the instant is closed, while the clock has outgrown the period of a running or waiting instance.
