---
'ugas': patch
---

[Fixed] Spec §12.4 — the Cue Manager example keyed looping cues by effect handle, so two effects carrying the same cue on one target started two loops and the first removal stopped a loop that §9.7 says must keep playing. Looping cues are now keyed by (target GC, cue tag): `Add` is sent on the `0 → 1` transition of that cue tag on the target and `Remove` on `1 → 0`, repeated notifications are no-ops, and the example no longer pushes into a map entry that was never created.
