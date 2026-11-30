---
'ugas': patch
---

[Added] `scripts/check_artifacts.py` runs the core behavioural corpus as packaged, against the packaged genre packs, so a published tree whose `conformance/core/` fixtures or pack entities were damaged by the build fails the check. Core scenarios are listed in `index.json` under the new manifest kind `core-conformance` (previously `doc`, with a path-shaped id), and the check fails when that listing differs from the files on disk.
