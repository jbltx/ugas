---
'ugas': patch
---

[Added] An Attribute Set's `attributes` MAY be a mapping from each Attribute's name to the Attribute without `name` (§6.5): `Health: {default: 100}`. A controller's `attributeSets` entry MAY write `set` for `name`, and `initial: {Health: 100}` for `attributes: [{name: Health, baseValue: 100}]` (§4.6). A tag entry MAY write `name` for `tag` (§7). `longForm` writes the long forms, and the reference check, the core runner and the authoring-evals grader read the new ones. In the `@ugas/spec` types, `AttributeSet.attributes` is now `Attribute[]` or a mapping of `AttributeEntry` (an `Attribute` without `name`); `longForm` gives the list.

[Fixed] The reference check names a controller `attributeSets` entry that writes neither `name` nor `set` instead of printing `'None'`, and `ugas-migrate multiply` labels a site in an effect named by `id` with that `id`. The Python checks (the reference check, `validate_dir.py`, the YAML portability check and the conformance runner) refuse a YAML document that writes the same key twice in one mapping, naming the key and its line, where they kept the last value; the TypeScript `yaml` reader already refused it.
