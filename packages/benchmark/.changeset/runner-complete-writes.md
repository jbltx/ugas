---
"ugas-benchmark": patch
---

Every file the runner writes is written in full: a write that returns fewer bytes is continued, one that makes no progress is an error, and a published record or summary is checked to hold exactly the bytes intended before it is renamed into place. A snapshot copy that cannot be written whole makes the run a runner failure instead of leaving a truncated file.
