---
'ugas': patch
---

[Added] A modifier may write `op`, another spelling of `operation` (§9.4); it writes exactly one of the two. The operation's value may start with a lower-case letter (`add`, `addPost`, `multiply`, `override`), for this property only. `longForm` writes `op` as `operation` and the value with its upper-case letter; the reference notes, the validator's version hint and `ugas-migrate multiply` read both spellings. In the generated types, a modifier's `operation` becomes optional beside a new optional `op`, and both take the four values with a lower-case first letter too.
