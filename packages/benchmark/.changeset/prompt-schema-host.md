---
"ugas-benchmark": minor
---

This is a behaviour change of the benchmark protocol: the prompt suffix now says where the pinned version's JSON Schemas (`https://ugas.jbltx.com/<version>/schemas/<type>.json`) and specification (`https://ugas.jbltx.com/<version>/`) are published, so a run without the UGAS skills can find them, and the protocol is now `ugas-benchmark/protocol@3`. The `schema` stage also validates a document whose `$schema` URL is wrong against the type that URL names, and reports those failures next to the URL failure; the stage still fails on a wrong URL.
