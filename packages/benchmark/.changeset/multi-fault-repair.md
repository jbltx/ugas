---
"ugas-benchmark": minor
---

A repair task can list several broken variants of its parent in `repair.broken`. The runner seeds the parent's reference with each variant's one differing file laid over it, refuses variants that cannot be combined, and records the list in `run.repair.broken`.
