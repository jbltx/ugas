---
"ugas-benchmark": minor
---

Depend on the published `@ugas/runtime` 0.1.0 instead of a linked clone. `pnpm runtime:setup` and the pin file are removed. A record's runtime commit is the package's `gitHead`, or null, and `dirty` is null. The behaviour acceptance always runs.
