---
"ugas-benchmark": patch
---

A run can no longer reuse an earlier run's solution and still be recorded clean. Each work directory is deleted once its output is archived (`--keep-workdirs` keeps them), anchored on the directory the runner created and never following a symlink; the outcome is recorded in `run.workdir`. The leak check is now an allow-list of the run's own work directory: any other path is contaminated when it is in a protected root and unknown otherwise. The runs root, the results directory, this checkout, the `--protect` paths and any kept or undeleted work directory are protected for every run.
