---
"ugas-benchmark": patch
---

[Fixed] The codex driver no longer fails at start in the macOS sandbox with "Failed to synchronize managed preferences": the profile lets codex read its own preference domain only, and preflight proves another app's domain stays unreadable.
