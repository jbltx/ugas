---
'ugas': patch
---

[Changed] Spec §13.7 — effect application authorization is reframed around what is actually sent. Clients send ability activation requests, never effect applications: the server executes the ability and derives every application itself, and MUST NOT take an effect class, spec, level, magnitude or `SetByCaller` value from a client. The validation list gains three checks — the ability is active (the application comes from an activation the server accepted and that has not ended), magnitudes are recomputed by the server, and rate (cooldown and cost on server state, plus the adapter's advertised request limits of §13.8.2) — and the effect-class check no longer talks about a client-supplied class. The example no longer shows a client-to-server "apply effect" RPC. Authoritative-only effects are identified as effects whose `EffectTags` contain `Gameplay.Effect.AuthoritativeOnly`.
