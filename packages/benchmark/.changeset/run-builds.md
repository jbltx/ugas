---
"ugas-benchmark": minor
---

Each run records the `@ugas/spec` and `@ugas/runtime` builds it used in `run.builds`: the lockfile integrity, whether it came from a local tarball, and the commit from `UGAS_BENCH_SPEC_COMMIT` / `UGAS_BENCH_RUNTIME_COMMIT`. The runner warns when a tarball build has no commit. On the site, a run on a tarball build is its own configuration; registry runs keep their keys.
