---
'ugas': patch
---

[Changed] An offline advance (§14.5) now compares each time at the time resolution the runtime has at that time's own clock, as live play does, instead of at the clock at the end of the gap. Nothing changes for a runtime with a fixed time resolution.
