---
"ugas-benchmark": minor
---

Run every model run on macOS inside `sandbox-exec` with the deny-default profile `sandbox/macos.sb`: the agent reads only system files, its binary's directory, the Python environment and its base interpreter, and writes only its work directory and a private per-run directory used for HOME, the temp directory and the Claude Code config. Preflight and `bench run` prove it with probes inside the same profile, and a model run is refused unless they pass, or `--unsandboxed` is given for an experiment (needed on Linux, which has no back end yet). Records gain `run.sandbox` (back end, profile hash, OS version, network mode, probe results, unsandboxed) and the summary counts unsandboxed runs. `ANTHROPIC_AUTH_TOKEN` is no longer passed to the agent. The network stays open in this version.
