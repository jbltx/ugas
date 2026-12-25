---
"ugas-benchmark": patch
---

The runner now sends the brief followed by one line that pins the UGAS version the grader accepts, under protocol `ugas-benchmark/protocol@1`. Each record's `run` part holds `protocol`, `brief_sha256`, `prompt_suffix`, `prompt_sha256` and the `$schema` versions found in the output. `bench preflight` shows whether the spec site's `latest` equals the pin.
