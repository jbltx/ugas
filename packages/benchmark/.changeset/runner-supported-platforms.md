---
"ugas-benchmark": patch
---

Model runs and `pnpm bench:python-env` refuse to start outside macOS and Linux, with exit 2, before anything is started or written. The driver starts a process only through one helper that puts it in its own process group and registers it for interrupt cleanup in the same step, and refuses where that is impossible. The grader, `pnpm grade`, the fake driver and `pnpm bench:skills` stay usable on any platform.
