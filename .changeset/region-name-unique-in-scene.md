---
'ugas': patch
---

[Changed] The regions of a scene have distinct `Name`s (§17.4, §18.5): a save names a region by its `Name`, so two regions of one scene with the same `Name` is an authoring error an implementation MUST report.

**Breaking for authored data:** a scene with two regions of the same `Name` is now invalid; rename one of them.
