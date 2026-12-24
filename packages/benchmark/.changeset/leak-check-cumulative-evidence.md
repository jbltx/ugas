---
"ugas-benchmark": patch
---

Keep leak evidence when a protected root is moved after capture: a path is a leak if it lies in a protected root as written or as resolved now, and the run's own only if every reading lies in its own directories. Each protected root's identity is checked after the run; in an unsandboxed run a moved or replaced one is recorded as contamination by its role.
