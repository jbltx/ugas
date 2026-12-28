---
'ugas': patch
---

[Fixed] Feedback from the Kepler implementation ([jbltx/kepler#113](https://github.com/jbltx/kepler/issues/113)).

- **YAML scalars (§1.3).** A boolean word in any case (`yEs`, `oN`) and a number with a leading zero (`00`, `007`, `0010.5`) are refused, even where PyYAML and YAML 1.2 happen to agree. `scripts/check_yaml_portability.py` now follows the text.
- **No infinite or NaN number (§1.3).** No UGAS number is `.inf` or `.nan`: a YAML document that writes one is refused, and the portability check reports it.
- **A document is a mapping (§1.3).** An empty, `null` or non-mapping document is refused, a trailing `---` included. `scripts/validate_schema_examples.py` reports one instead of skipping it.
- **Attribute references in the schemas.** Every property that names an Attribute refers to the new `$defs/AttributeReference` (a map keyed by attribute names marks its `propertyNames`). `check_example_references.py` reads those marks instead of a hand list; `checkReferences` in `@ugas/spec` exports the same table as `ATTRIBUTE_REFERENCES`.
- **Controller schema.** An `attributeSets` entry and its `attributes` entries require `name`.
- **An advance by 0 keeps `captureTimestamp` (§14.5).** Only an advance by more than 0 writes the reading it is given. `S64` now gives a reading to its zero step.
- **A cost's executions (§8.3).** The cost check runs a Cost effect's `executions` after its Modifiers, on a copy of the random streams, with the numbers the Commit would draw; the check draws nothing. A capture or result on an Attribute the owner lacks is not affordable. The Python reference refuses an `affordable` check on such a cost, which it does not model.
- **Curve interpolation order (§9.4.2).** At a point's `in`, a curve is that point's `out`. Between points the weights come first, then a difference of the outs when they share a sign, else a weighted sum: no step overflows for finite points. Core scenarios `M16` to `M18` pin curves between very large points and points one ulp apart.

**Breaking for authored data:** a YAML document with `.inf`, `.nan`, a mixed-case boolean word or a leading-zero number, an empty document, or a controller `attributeSets` entry without `name`, no longer passes the checks.
