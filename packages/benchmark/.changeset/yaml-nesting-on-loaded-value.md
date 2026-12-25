---
"ugas-benchmark": patch
---

Count YAML nesting on the loaded value instead of re-stating what tags and merge keys do. An alias inside `!!pairs` can no longer pass the limit, and an explicit `!!merge` key, quoted or not, is counted as the merge it is. The composed nodes keep a generous height bound only to protect the stack, and the written nesting is still counted on the text.
