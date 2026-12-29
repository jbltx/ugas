---
'@ugas/runtime': minor
---

[Fixed] `PredictionClient.receive` refuses an update whose `includedBases` names a Base the client never allocated (`unknown-request`) or whose `checkpointFrame` is above the client's `frame` (the new `checkpoint-beyond-frame`), and answers `resync` (§13.8.6). An outcome or an included Base at or below the watermark is still ignored, whatever its result. Tests pin that a replayed instance ranks after every instance then active in the group (§13.8.5), that equal validation deadlines on several controllers fire in the order the attempts became pending (§8.8.1), and that a pending attempt takes its seed at Commit, in commit order.
