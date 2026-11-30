---
'ugas': patch
---

[Fixed] `ugas-schema-author` simulator — inputs that used to be silently reinterpreted, or that ended in a Python traceback, are now reported as a one-line `error:` with exit code `2`.

- `duration_policy` is required. A missing one defaulted to `Instant`, so an effect that lost that line permanently wrote to the Base Value what was authored as a temporary modifier.
- `duration` is required on a `HasDuration` effect. A missing one defaulted to `0`, an effect that expires the instant it is applied.
- NaN and infinity are rejected everywhere a number is read: attribute initial values, clamp bounds, modifier values, `duration`, `period`, `apply_at`, the `simulation` block, and the `--duration` / `--timestep` flags. YAML spells them `.nan` and `.inf`; every comparison against NaN is false, so it passed each range check and poisoned the whole run. An integer too large for a float is rejected the same way instead of raising `OverflowError`.
- `execute_on_application` must be a real boolean. A quoted `'false'` is a non-empty string and was read as true.
- A config file that does not exist, is a directory, or is not valid YAML, and an `--output` path that cannot be written, are reported instead of raising.
- `simulate()` called as a library validates its `duration` and `timestep` arguments the way the CLI validates its flags.

**Breaking for authored simulator configs:** an effect without `duration_policy`, or a `HasDuration` effect without `duration`, must add the missing key.
