---
"ugas-benchmark": patch
---

Store the leak verdict's inputs in each record (`run.verdict_inputs`, no paths) so a later verdict rule can recompute it. Records written before this cannot be recomputed exactly: their roots, `.claude` check and hidden-root checks were never stored.
