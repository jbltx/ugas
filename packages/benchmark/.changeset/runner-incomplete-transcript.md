---
"ugas-benchmark": patch
---

A run whose transcript stops before its result message keeps the protected paths it already shows, so a known leak is still reported as `contaminated: true` with its evidence. Without a leak, an incomplete transcript stays unknown.
