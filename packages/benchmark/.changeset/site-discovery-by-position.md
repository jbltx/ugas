---
"ugas-benchmark": patch
---

Results site: read runs by position, `<batch>/<task>/<n>/record.json` under the results root, so a batch or task named like the archive or a record is still read; name every skipped entry (an interrupted run, a file out of place, an empty batch or task) with its reason and count runs read and entries skipped. `bench run` and task loading refuse a name the results layout reserves (`ugas`, `record.json`, `summary.json`) or cannot hold, before anything is written.
