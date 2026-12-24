---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.33 and grades with `@ugas/runtime` 0.12.0. Agents are told to use `v1.0.0-draft.33` for every `$schema` (the protocol wording is unchanged, so the protocol id stays `protocol@3`), and every task's data names the new draft. Draft.33 adds accepted short forms (an ability `effects` list, an implied `durationPolicy`, `period: n`, short `kind` values) and newly refuses an effect with a `period` but neither `duration` nor `durationPolicy`; no reference uses that case, so every reference still passes and every broken solution still fails as stated. Records made on the earlier draft are not comparable with new ones.
