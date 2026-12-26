---
"ugas-benchmark": patch
---

Pin the skills lock to the `1.0.0-draft.39` skills bundle. Two skills changed (`gameplay-creator-assistant` and `ugas-schema-author`): their descriptions now make the authoring skill load for any authoring request, so runs before and after this change are not strictly comparable. The spec and runtime pins stay at draft.37, whose spec text and schemas match draft.39.
