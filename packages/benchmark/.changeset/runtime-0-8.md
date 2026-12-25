---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.28 and grades with `@ugas/runtime` 0.8.0. Agents are now told to use `v1.0.0-draft.28` for every `$schema` (the protocol wording is unchanged, so the protocol id stays `protocol@2`), and every task's data names the new draft. Every reference still passes and every broken solution still fails as stated. The skills lock is left as it is. Records made on the earlier draft are not comparable with new ones.
