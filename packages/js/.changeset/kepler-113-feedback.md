---
'@ugas/runtime': minor
'@ugas/viewer': patch
---

[Changed] The YAML portability check follows §1.3: a boolean word in any case, a number with a leading zero, and `.inf` or `.nan` are reported, even where two parsers agree.

[Changed] `canAfford` runs the cost effect's `executions` after its modifiers, on a copy of the stream the Commit would draw from (§8.3), and takes the attempt's activation stream as an optional third argument. The check draws nothing; a capture or result on an attribute the controller lacks answers `false`.

[Fixed] `loadGame` refuses a document that is empty, `null` or not a mapping (§1.3), such as the empty document a trailing `---` leaves; it used to skip it.

[Fixed] A curve between very large points, such as (1, 0) and (5, 1e308), or of opposite signs, has its value: the interpolation computes the weights first and never overflows (§9.4.2). At a point's `in` the curve is that point's `out`.

[Fixed] The arena declares `MoveSpeed` (5) in `CombatStatsSet`. docs/playtest.md lists the host conventions: forward is -Z, the action named `Move` walks, speed is the Current Value of `MoveSpeed`.

[Fixed] The viewer's `window.ugas.advance` carries the fraction of a tick to the next call, a pause toggle between them included, so the same total time runs the same ticks however it is split, as the headless host now does: 100 advances of 0.01 s run 60 ticks.

[Changed] The headless host's `advance(seconds)` runs fixed ticks of 1/60 s (or of `step`) and carries the fraction of a tick to the next call, as the viewer does; a successful load drops the carry. It used to run `ceil(seconds / step)` equal sub-steps summing to `seconds`. The same advances now run the same ticks in both hosts: 100 advances of 0.01 s run 60 ticks, and an advance shorter than a tick runs none until the carry reaches one. `makeTickCounter` is exported.
