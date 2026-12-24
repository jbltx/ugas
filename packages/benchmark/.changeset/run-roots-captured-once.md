---
"ugas-benchmark": patch
---

The roots of a run are captured once, before the agent starts, and never resolved again. The leak check resolves only the accessed path and compares it with the roots as captured, so an agent that replaces its private directory, its work directory or a read root with a link to a protected checkout no longer makes that checkout its own. After the agent ends, the work and private directories are checked against the identity captured at the start; one that was replaced, removed or turned into a link makes the run a runner failure, is no longer treated as the run's own, and keeps any known leak. The leak check now runs even when the work directory could not be snapshotted.
