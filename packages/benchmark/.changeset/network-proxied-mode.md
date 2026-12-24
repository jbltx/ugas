---
"ugas-benchmark": minor
---

Close the network for sandboxed runs. The default `--network proxied` mode starts one allow-list proxy per run and the macOS profile allows outbound TCP only to that proxy's loopback port: no other host, no other loopback port, no UDP and no DNS socket. The agent's environment points every proxy variable at it and turns off Claude Code's nonessential traffic. Five new probes prove it before any real run: a listed host answers through the proxy, an unlisted one is refused, and a direct connection, another loopback port and the DNS resolver are denied. `--network open` keeps the old behaviour and is recorded. Each record lists the hosts its proxy was asked for, and the summary counts runs with a refused host.
