---
"ugas-benchmark": patch
---

Add a sandbox probe: hard-linking a checkout file into the work directory must be denied. Resolve the runs, results and protected directories once, to real paths, for the guards, the sandbox and every run.
