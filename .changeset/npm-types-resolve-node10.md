---
'ugas': patch
---

[Fixed] `@ugas/spec/references` and `@ugas/spec/types` resolve under TypeScript's `node10` module resolution: the package gains a `typesVersions` map mirroring its typed `exports`. The package's type test now imports `@ugas/spec` through the built package's own `package.json` (under both `NodeNext` and `node10`) instead of a `paths` alias that bypassed `exports`, and the README, build log and comments use the package's real name rather than the stale `ugas`.
