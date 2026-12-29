---
'ugas': patch
---

[Fixed] A restored snapshot can no longer stall the next advance ([jbltx/kepler#412](https://github.com/jbltx/kepler/issues/412)).

- **The restoring clock's window (§14.3.3).** A running record of a periodic effect is restored only when the time resolution at its activation time (`clock − periodElapsed − executionCount × period`) and at the clock is below its period. Outside it the due times fall behind the clock or stop moving, and the catch-up of §9.3 rule 3 has no bound. A load refuses such a document with the new reason `clock-mismatch` (§14.4.1). An advance checks it on the clock its gap starts at, and each periodic instance it runs on the clock that run ends at (its expiry or the end of the gap), so a huge `elapsed` is refused rather than running without end.
- **Live play writes no such record (§9.1, §14.2).** An application of a periodic effect fails when the time resolution at its instant is not less than its period (§9.1 test 6). A capture is refused while the clock has outgrown the period of a running or waiting instance, so a runtime never writes a save its own load refuses. Core `S81` covers both sides.
- **The expected time of a world load (§14.6).** After every update the world's clock is the time the host advanced it to. A host that keeps its own count of time, such as a world tick, gives it to the world load as the expected time, and a save whose `time` is not it is refused (`clock-mismatch`).
- **No cap on catch-up.** The spec still runs every missed execution. A non-normative note allows a runtime to offer a safety limit, outside conformance.
- **Conformance.** Core `S78` (a record a clock cannot hold is refused) and `S79` (a record a billion periods old loads and runs once a period), engine `E134` (an expected time far ahead refuses the load) and `E135` (the save's own time is accepted). The scenario format adds `expected_time` on a world `load`, and `clock-mismatch` to the reasons. The Python reference checks the window.
