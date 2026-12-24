---
"ugas-benchmark": minor
---

The benchmark now targets `@ugas/spec` 1.0.0-draft.32 and grades with `@ugas/runtime` 0.11.0. Draft.32 renames every data key to camelCase, so every task's data is converted with the spec's own `ugas-migrate` and names the new draft in `$schema`. Agents are told to use `v1.0.0-draft.32` (the protocol wording is unchanged, so the protocol id stays `protocol@3`). Records made on earlier drafts stay readable but are not comparable with new ones.
