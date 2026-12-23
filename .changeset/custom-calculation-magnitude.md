---
'ugas': patch
---

[Fixed] A `CustomCalculation` magnitude is evaluated once, when the effect is applied (or queued), and the instance keeps the value for its life: periodic executions and recalculations use it, it is never live and it never makes a late `Source` read; a `RunInMerge` re-application evaluates it again (§9.4.2, §9.6). A saved effect record gets the optional `customMagnitudes`, the kept value of each such modifier keyed by its index in `modifiers` (`{"0": 12.5}`); a load refuses a record that lacks one (`content-mismatch`, §14.3.2, §14.4.1). A runtime that re-evaluated these magnitudes after application must change. A save written before this rule has no `customMagnitudes` and is refused on load if its effect has such a modifier.
