---
"ugas-benchmark": patch
---

YAML nesting is counted only on what YAML calls a collection, in the text and in the composed nodes, never on the loaded values, so a timestamp (a `Date`) or `!!binary` value (a `Buffer`) adds no level. `!!set` counts as the mapping it is written as, `!!omap` and `!!pairs` as the sequence of mappings they are written as. A timestamp or binary value where the schema expects a string fails the schema stage with `must be string`.
