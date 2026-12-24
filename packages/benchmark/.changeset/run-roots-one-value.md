---
"ugas-benchmark": patch
---

The roots of a run are worked out once, as one value that the sandbox profile parameters, the set-up checks, the probes and the leak check all take. The home directory probe no longer picks a directory the run may read, such as a Python environment kept in the home directory. The leak check treats the run's private directory as its own, like the work directory, so a runs directory in the temp directory no longer marks the agent's own HOME files as contaminated; another run's private directory is still a leak.
