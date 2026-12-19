---
'ugas': patch
---

[Fixed] The conformance runner checks a reported world save against the genres root the run was given (`--genres`), not the repository's own, so a valid world save of a scene from a custom pack passes.
[Fixed] The trace schema accepts empty `states` after a world save that lists no instance is restored or loaded, as the README requires. A one-controller trace still has a `state` on each event.
