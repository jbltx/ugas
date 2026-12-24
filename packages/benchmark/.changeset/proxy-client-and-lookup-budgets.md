---
"ugas-benchmark": patch
---

The run's proxy now counts everything a client makes it hold. It keeps at most 128 client connections across its two listeners, destroying one more at accept before reading it, and destroys a client that has not sent a complete request head within 10 seconds; both are counted under `<unread>`. A name lookup holds its slot until it settles, even after its client left, at most 32 are pending, and requests for the same name share one lookup in flight. It dials at most the first 8 checked answers of a name.
