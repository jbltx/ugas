---
'ugas': patch
---

[Fixed] An instance that an expiry applied and that waited in a `RunInSequence` queue now also applies none of its
`ExpirationEffects` when it expires at the instant of that expiry, so such a chain ends instead of running forever.
