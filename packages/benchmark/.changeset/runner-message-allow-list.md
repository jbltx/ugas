---
"ugas-benchmark": patch
---

The transcript check now accepts only documented message types it understands: `assistant`, `user` with text, image or tool result content, `result`, and a listed set of `system` subtypes. Any other message type or nested block makes the contamination verdict unknown instead of being skipped.
