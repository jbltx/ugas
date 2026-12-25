---
"ugas-benchmark": patch
---

The leak check now keeps relative paths from shell commands and Glob patterns, and expands `~`. A run is reported clean (`contaminated: false`) only when every file access could be checked. A command the transcript cannot follow, such as inline code, a module, a script the agent wrote, shell expansion or a directory change, makes it `null`, unknown. `summary.json` counts contaminated, clean and unknown runs per row.
