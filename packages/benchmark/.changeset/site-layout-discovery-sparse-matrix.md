---
"ugas-benchmark": patch
---

Results site: find records by following the runner's layout, shared with the runner in one module, and skip the archive, kept snapshots, temporary files and every dot name without reading them, so nothing an agent writes can add, change or remove a run or stop the build; `--run-id` may no longer start with a dot. Index the task and model pairs once, so the index and data.json grow with the runs, and show the matrix as one row per occupied pair, with a note, above 2,500 cells.
