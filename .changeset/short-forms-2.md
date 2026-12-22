---
'ugas': patch
---

[Added] More short forms: an ability may list `effects` (an effect name, or `{effect, target}` with `target` `Self` or `Target`) in place of `ApplyEffectToOwner` and `ApplyEffectToTarget` tasks, an effect may leave out `durationPolicy` (`HasDuration` with a `duration`, else `Instant`), a `period` may be a number (an effect with a `period` writes a `duration` or `durationPolicy: Infinite`), and `kind` may be `Effect`, `Ability` or `Controller`. Each is the same document as its long form, and `longForm` expands them; its `type` argument is now optional.

[Fixed] `documentType` notes a `$schema` that is not the canonical URL of the document's `kind`, `validate_dir.py` also checks the body of a file with an unknown `kind` against its `$schema` type, `ugas-migrate` reports a key written in both spellings and keeps the camelCase value, the core format describes the `roll` keys by their names, and a test keeps the reference checker's root properties in step with the schemas.
