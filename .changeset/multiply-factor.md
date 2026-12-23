---
'ugas': patch
---

[Changed] A `Multiply` modifier's magnitude is a factor (`1.5` multiplies by 1.5, `0.75` takes 25% off, `1` changes nothing) where it was the change (`0.5` was +50%); modifiers that share a `channel` add what each changes, `1 + Σ (f − 1)`, and `ugas-migrate multiply` converts old data.
**Breaking for authored data:** a document written for an earlier draft still validates but gives other results until it is converted.

- Every form converts by `+ 1`: a number `n` becomes `n + 1`; a `ScalableFloat` `value` with no `curve` becomes `value + 1`; an `AttributeBased` magnitude gets `postMultiplyAdditive + 1` (added as `1.0` when absent).
- Upgrade `@ugas/spec` alone first.
- Run `npx -p @ugas/spec ugas-migrate multiply --from <your $schema version> --check <data folders>` and read the list.
- Run it again without `--check` (add `--unversioned` only for folders whose documents carry no versioned `$schema`, named one by one). It rewrites the `$schema` version of every document at `--from` in each file it converts, so a second run changes nothing.
- A file with a curve, a `SetByCaller` value, a `CustomCalculation`, a value behind a YAML anchor, or a save whose `setByCallerMagnitudes` key feeds a `Multiply` is left entirely as it is and listed on every run: convert the whole file and its `$schema` version by hand. Read the `code` lines too.
- Prove the result with `ugas-migrate multiply --from <same version> [--unversioned] --verify <the tree before> <data folders>`: it checks every `Multiply`; keep its last line.
- Change the runtime (aggregator, Instant write, calculation result, cost check) in the same change. An Execution Calculation result with `operation: Multiply` and a `CustomCalculation` that feeds a `Multiply` must return the old value + 1. Converting an old save's `setByCallerMagnitudes` key is the title's job (§14.4.1); the save `version` does not change.
- Results of converted data are equal up to floating-point rounding for every converted `Multiply` (the old `1 + (-0.7)` is `0.30000000000000004`, the new `0.3` is exact).
- The validators help find old data: a set whose `$schema` version is not the bundle's, and that holds a `Multiply`, is told to convert instead of editing the version; and a static `Multiply` factor below 0, of 0 or of 1 gets a note.
