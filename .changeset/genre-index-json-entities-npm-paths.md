---
'ugas': patch
---

[Added] `@ugas/spec` exports `genres()`: the genre pack index with package-relative paths (`genres/rpg/entities/attribute_set.yaml`). `genres/index.json` keeps the site's `v<version>/genres/...` paths, which name no directory inside the npm tarball; `genres()` does for it what `files()` does for `index.json`. `scripts/build_genre_manifest.py` now also lists `.json` and `.yml` entity files, which it silently skipped, and fails on an entity file with no document.
