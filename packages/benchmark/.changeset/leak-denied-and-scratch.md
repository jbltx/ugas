---
"ugas-benchmark": patch
---

The leak check follows rule `leak-outcome/4`. A tool call that was denied, or a file tool call that failed on its path, is no longer a leak or a write: one that reached a hidden root makes the run `attempted` at most, marked in `verdict_inputs.denied`. In a sandboxed run, a write to the private directory or `/tmp` no longer makes the verdict unknown, though a read of the same path still does.
