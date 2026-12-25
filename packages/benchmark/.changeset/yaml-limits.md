---
"ugas-benchmark": patch
---

The grader refuses entity files past fixed limits before anything recursive reads them: nesting deeper than 64 levels (after aliases), more than 100 documents, aliases that expand past 1000 nodes, or an alias cycle. Each fails the files stage with a fixed code, the same on every machine. The runner's schema version scan uses the same limits, and a transcript line nested deeper than 64 levels counts as unverified.
