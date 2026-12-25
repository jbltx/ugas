---
"ugas-benchmark": patch
---

Agent output is treated as hostile. Every run now writes a record whatever the agent left or the driver did, with failed steps noted in `run.error`, and a run that throws no longer stops the rest of the matrix or its summary. The grader and the runner never follow a symlink or open a special file in the output, and skip files over 4 MiB, non-UTF-8 entity files and trees that are too deep.
