---
"ugas-benchmark": patch
---

A leak only guessed from a command that could not be parsed no longer makes a run contaminated: with no sure leak, the run is clean when the rest is clean, otherwise unknown (rule `leak-outcome/3`). A write outside the work directory noted by the driver counts once as unverified, not twice. `run.verdict_inputs.unverified_kinds` names each unverified access by kind, with no path; it is optional, so older records stay valid.
