---
"ugas-benchmark": patch
---

The codex driver no longer stops a healthy run whose model thinks for over a minute before its first token count: before the first usage read, any rollout growth restarts the clock, and a first read must still come within ten minutes.
