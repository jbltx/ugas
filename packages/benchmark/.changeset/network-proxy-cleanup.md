---
"ugas-benchmark": patch
---

Register the proxy for interrupt cleanup before its first socket listens, record `contacted: null` when no proxy ran for a run, and name each refused host with its number of runs in the summary (`refused_hosts`).
