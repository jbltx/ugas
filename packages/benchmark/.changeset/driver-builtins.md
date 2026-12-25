---
"ugas-benchmark": minor
---

Claude Code's own bundled skills and plugins are listed per exact driver version in `drivers/claude-code.builtins.json` and recorded as `run.context.driver_builtins` instead of being unexpected context. A version without an entry exempts nothing, preflight checks that the installed `claude` has one, and an installed skill named like a built-in is refused. `pnpm bench preflight --driver-builtins <file>` checks against another file of that format; `bench run` refuses it.
