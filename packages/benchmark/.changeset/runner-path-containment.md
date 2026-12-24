---
"ugas-benchmark": patch
---

Path containment is one shared rule. A name that starts with two dots, such as `..reference`, is now inside its directory, so reading it from a protected checkout is reported as a leak. Existing paths are compared in the filesystem's own case.
