---
"ugas-benchmark": patch
---

Deny the checkout, the `--protect` roots, the runs and results directories and the home directory by name in the macOS profile, after the system allows, and probe each of those very roots on a file that exists there. Refuse a setup the profile cannot express.
