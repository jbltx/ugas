---
"ugas-benchmark": patch
---

Refuse a `--skills-dir` folder with no `SKILL.md` before any run (exit 2), and fail the preflight skills item for it. Dot folders and `tests`, `evals`, `__pycache__` and `node_modules` are not skills and are skipped.
