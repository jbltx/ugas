---
"ugas-benchmark": patch
---

Rewrite the proxy's tunnel as an explicit state machine: exact relay with backpressure and half-close both ways, at most 16 KiB held before the tunnel is open, refusals that read nothing more and close once flushed, and staggered dialling with a timeout per attempt within the overall deadline.
