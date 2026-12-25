---
"ugas-benchmark": minor
---

Add a Claude Code driver. It runs Claude Code headless in the work directory with the brief on stdin, stream JSON output kept as the transcript, and permissions limited to the work directory, Python and the spec site. It parses model, tokens, cost, turns and exit from the output. It has only been tested against a stub executable.
