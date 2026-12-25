---
"ugas-benchmark": minor
---

Add the runner core: an agent driver interface, a fake driver that makes no model call, isolated work directories outside any checkout, skills copied in with a sha256 per skill, a spend guard, a leak check over paths, and a per run summary. Each run is graded and written as `record.json` with the agent's output.
