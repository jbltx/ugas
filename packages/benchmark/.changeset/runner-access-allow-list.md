---
"ugas-benchmark": patch
---

The contamination check is now a strict allow-list. A shell command counts as checked only when it is exactly `python3 <script> <args...>` with words made only of letters, digits, `_`, `.`, `/` and `-` (plus `--name=value` options), a script from the installed skills and no argument under `.claude`; anything else, any unknown tool or input, a write under `.claude` or outside the work directory, or a change to `.claude` during the run makes the run unknown. Glob and Grep are checked by their real search root, and a path that is an ancestor of a protected checkout, or reaches one through `..` or a symlink, counts as a leak. The agent runs with `PYTHONDONTWRITEBYTECODE=1`, so running a skill does not change it.
