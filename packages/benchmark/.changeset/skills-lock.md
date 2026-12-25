---
"ugas-benchmark": minor
---

Add `skills/skills.lock.json`, the pinned skills (source repository, tag, commit, path, and each skill's runner hash), with its schema, and `pnpm bench:skills --check <dir>` and `--write <dir>` to compare a skills directory with the lock or write it. Skill files are now read as regular files only, without following links, and refused over 8 MiB.
