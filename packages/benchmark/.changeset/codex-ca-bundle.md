---
"ugas-benchmark": patch
---

[Fixed] Codex runs get the Python environment's CA file through `CODEX_CA_CERTIFICATE` and `SSL_CERT_FILE`, since the sandbox keeps trustd closed; a new probe proves codex completes a TLS request inside the sandbox.
