---
'ugas': patch
---

[Fixed] The docs preview workflow no longer interpolates event data into shell or script text. The commit id, pull request number and branch name reach the step through `env`, are validated, and the branch name used for the preview deployment is reduced to `[A-Za-z0-9._-]`; the PR comment step reads its values from `process.env`.
