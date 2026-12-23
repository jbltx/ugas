---
'ugas': patch
---

[Added] More short forms: a tag registry may have a `name` and a `description`; an attribute set, effect, ability or controller may write a root `description` for `metadata.description` (not both); an effect's `duration` may be the group `{policy, seconds}` for `durationPolicy` with `duration` (`{policy: Infinite}` and `{seconds: 3}` too), and a period may write `seconds` for its `period`; an attribute reference may be written `Set.Attribute`, and the reference check refuses one whose set is not defined or does not declare the attribute. Each is the same document as its long form, and `longForm` expands them. `validate_dir.py` gives hints for `duration: {type: Duration, seconds: n}`, `duration: instant` and a period with both spellings.

**Breaking for authored data:** the name of an attribute or of an attribute set may no longer hold a dot (`.`).
