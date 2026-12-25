---
"ugas-benchmark": patch
---

Read `~` in a transcript as the agent's HOME, its private directory, instead of the runner's home, so listing its own HOME is no longer taken for a read of an ancestor of the checkout.
