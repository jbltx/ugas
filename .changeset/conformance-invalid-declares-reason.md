---
'ugas': patch
---

[Changed] Every fixture in `conformance/invalid/` declares why it must be rejected: `conformance/invalid/expected.json` maps each file to the failing JSON Schema keyword and instance path, and `scripts/run_conformance.py` fails a fixture that is rejected for any other reason. Files with no document, nested directories and non-fixture files in the corpus are errors. 26 new invalid and 5 new valid fixtures cover the closed schemas and the new fields.
