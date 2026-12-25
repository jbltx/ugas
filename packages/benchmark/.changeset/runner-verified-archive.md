---
"ugas-benchmark": patch
---

An archive failure is a runner failure. The archived output is verified against the snapshot (file list, sizes and hashes) and recorded in `run.archive`. Until that succeeds, nothing is deleted: on failure the snapshot and the work directory are kept, and the record gives the snapshot's path relative to the run directory. A work directory that cannot be snapshotted is kept too.
