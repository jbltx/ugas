---
"ugas-benchmark": patch
---

Keep a run's work and private directories as captured when one is replaced or removed, and mark it untrusted instead. Relative paths in the transcript still resolve against the captured work directory, never the runner's current directory, so an ordinary access is no longer taken as a leak of the checkout. An access that resolves only into an untrusted directory is unknown; one that really reaches a hidden root is still a leak.
