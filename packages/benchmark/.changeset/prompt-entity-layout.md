---
"ugas-benchmark": minor
---

The prompt suffix now has a second line: "Put every entity file directly in the pack's `entities/` folder, named `*.yaml`, with no sub-folders." It states what the grader's `files` stage already enforces. The prompt changed, so the protocol is now `ugas-benchmark/protocol@2` and `prompt_sha256` differs from earlier runs. Pass rates from before and after this change are not strictly comparable.
