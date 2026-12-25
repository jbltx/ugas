---
"ugas-benchmark": patch
---

Make every sandbox probe prove what happened instead of inferring a denial from how the command ended. Each probe prints a start marker and a result line carrying a random token, with the operation's own error number; a probe that never started (a profile that could not be applied, a missing tool, a timeout) or gave no result could not test, and only EPERM counts as a denial.
