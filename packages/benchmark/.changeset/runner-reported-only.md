---
"ugas-benchmark": patch
---

`reported_model` and `reported_effort` hold only what the driver reported. The Claude Code driver no longer falls back to the requested model when its output names none, and leaves effort null because its output never reports one. The fake driver no longer echoes the requested effort. The README now says which `run` fields are requested, reported or observed.
