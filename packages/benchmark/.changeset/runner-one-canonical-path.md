---
"ugas-benchmark": patch
---

The runner turns every path into its canonical form one way only, with native resolution, so a temp directory spelled in another letter case no longer fails the private directory's identity check. The macOS CI job now relies on the preflight exit status and named probes instead of a line count.
