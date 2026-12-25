---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.31 and grades with `@ugas/runtime` 0.10.0. Agents are now told to use `v1.0.0-draft.31` for every `$schema` (the protocol wording is unchanged, so the protocol id stays `protocol@3`), and every task's data names the new draft. Draft.31 only adds accepted short forms, so every reference still passes and every broken solution still fails as stated. Records made on the earlier draft are not comparable with new ones.
