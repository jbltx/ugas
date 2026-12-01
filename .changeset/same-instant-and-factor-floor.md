---
'ugas': patch
---

[Fixed] §9.3 rule 7 states how "the same instant" is decided, which the timing rules and the `P04` / `P13` scenarios already depended on: over the authored decimal values, by an exact time representation or by a tolerance (reference `5e-11` absolute, `1e-12` relative for binary64 time). §1.5 states the numeric model, and §5.3 fixes the order sums and products are taken in (application order) so floating-point results are reproducible. Override ties are decided by application order, not by a timestamp. [Changed] A `Multiply` factor is never negative: a channel's factor is `max(0, 1 + Σm)` and an Instant `Multiply` scales the Base Value by `max(0, 1 + m)` (§5.2, §5.3). Penalties summing past −100% used to be unspecified and flipped the sign of the value in the reference simulator; they now remove the whole value. Core scenarios `C16` and `C17` pin it. **Breaking for runtimes that let a factor go negative.**
