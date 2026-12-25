---
"ugas-benchmark": patch
---

Skills are installed exactly or refused. A symlink or special file in a skill, or a `SKILL.md` that is a symlink, not a regular file or empty, stops `pnpm bench run` with exit 2 before any run starts and fails the preflight skills item. After the copy, each installed skill is checked to hold the same files and hash as its source and its `SKILL.md`.
