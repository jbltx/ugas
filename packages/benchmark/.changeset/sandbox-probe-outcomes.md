---
"ugas-benchmark": patch
---

Keep the sandbox socket probe within the 104 byte address limit whatever the temp directory is, and give every probe three outcomes: expected, unexpected, or could not test, which fails the gate but names the reason (a missing tool, a timeout, a path too long, an error that is not the sandbox's).
