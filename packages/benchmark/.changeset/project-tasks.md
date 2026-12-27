---
"ugas-benchmark": minor
---

Project tasks: a small game under `games/<game-id>/` and a series of requests against it. Each task names one step; the agent starts from the game before that request and is graded on the request's scenarios and on every earlier scenario still in force (`grade.project`). Scenarios may also carry range checks (`measure`: `value`, `time_until`, `count`) that the benchmark evaluates on the runtime's trace.
