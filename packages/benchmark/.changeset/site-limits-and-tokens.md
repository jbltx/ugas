---
"ugas-benchmark": patch
---

Results site: count cache read and cache write tokens in the total and show each kind on the run page and leaderboard. Give the builder its own limits per record, replay JSON, collection, record count and run archive, instead of the grader's, so records with long runtime traces and large collections build. Replay JSON is written record by record, and only summaries stay in memory.
