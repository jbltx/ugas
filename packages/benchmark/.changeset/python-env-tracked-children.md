---
"ugas-benchmark": patch
---

`pnpm bench:python-env` starts the host interpreter, pip and the environment's interpreter tracked in their own process group. A signal stops that group and the command exits with the signal's status; an interrupted build leaves a marked directory without digest, as a failed one does.
