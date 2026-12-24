---
"ugas-benchmark": minor
---

Add the network allow list (`sandbox/network.json`) and the runner's allow-list proxy: CONNECT only to listed host names and ports, refusing IP literals, plain HTTP and names that resolve to this machine or a private network, with a per-run log of hosts, verdicts and byte counts. `run.sandbox.network` becomes an object (mode, allow list hash, hosts contacted). Resources such as the proxy are now released by the interrupt handler and on the CLI's single exit path.
