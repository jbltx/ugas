---
'ugas': patch
---

[Fixed] `llms-full.txt` includes genre pack entities authored as `.json` or `.yml`, not only `.yaml`, in a stable sorted order and with the matching code-fence language. The genre manifest already listed all three formats, so a JSON entity was published but missing from the LLM bundle.
