---
"ugas-benchmark": patch
---

The sandbox probes never create a missing runs or results directory: they probe a private stand-in in its nearest existing ancestor and say so. They remove only what they created exclusively under a random name, after checking its identity, so files another invocation puts in a shared directory meanwhile are kept. Preflight's empty directory and the run's snapshot follow the same rule.
