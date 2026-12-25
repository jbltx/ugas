---
"ugas-benchmark": minor
---

Runner: add a `codex` driver that runs the OpenAI Codex CLI headless, with its own allow list, price table and live cost cap read from Codex's session file. It is not calibrated yet, so a real codex run is refused unless it is a single `--calibration-run`, whose record is marked `run.calibration: true`.
