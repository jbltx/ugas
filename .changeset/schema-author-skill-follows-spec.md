---
'ugas': patch
---

[Fixed] The `ugas-schema-author` skill agrees with the spec: periodic tick counts follow §9.3 (`Duration` 12 / `Period` 1 is 12 executions, 13 with execution on application — the guidance recommended the 13-tick setting for a 12-tick poison), re-application is described by `ExecutionPolicy` / `MaxInstances` instead of stacks, `GrantedTags` on an Instant effect is called out as invalid, and the audit checklist and its eval no longer ask for findings that do not exist in the repository.
