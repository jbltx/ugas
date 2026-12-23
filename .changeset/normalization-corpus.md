---
'ugas': patch
---

[Added] `conformance/normalization/` pairs documents as authors write them with the long form they stand for, so a normalizer in any language can test itself; `scripts/run_normalization_conformance.py` and the package tests run it. The validators now print a note for each tolerated spelling (a root `id`, `op`, a lower-case operation, a `duration` group, ...) naming the format's spelling: `formNotes` in the package, `ugas-migrate`, and `NOTE` lines from `validate_dir.py`. Notes never fail a set.
