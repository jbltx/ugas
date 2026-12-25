---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.26 and grades with `@ugas/runtime` 0.6.0. Agents are now told to use `v1.0.0-draft.26` for every `$schema` (the protocol wording is unchanged, so the protocol id stays `protocol@2`), and every task's data names the new draft. Every reference still passes and every broken solution still fails as stated. The skills lock still points at the 1.0.0-draft.25 skills bundle until a new one is released. Records made on the earlier draft are not comparable with new ones.
