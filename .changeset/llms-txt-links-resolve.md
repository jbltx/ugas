---
'ugas': patch
---

[Fixed] The generated `llms.txt` links the resource manifest as `v<version>/index.json` and the versions manifest as `versions.json`. Both links were written relative to the version directory although `llms.txt` is served from the site root, so they pointed at a missing `/index.json` and above the root. `check_artifacts.py` now fails on an `llms.txt` link that does not resolve from the docs root. The pack count the generator prints no longer includes `_template`.
