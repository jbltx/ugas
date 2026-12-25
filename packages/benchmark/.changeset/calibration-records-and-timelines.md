---
"ugas-benchmark": patch
---

A record of a `--calibration-run` is never a result: the site build leaves it out of every row, page and count, in a preview too, and says how many it skipped; the publishing gate names it as a calibration run. `pnpm bench:timeline` skips a run whose record names a driver that derives no timeline (codex), as the runner does, instead of writing an empty one.
