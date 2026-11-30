---
'ugas': patch
---

[Added] Effects gain `EffectTags`, which describe the effect and are never granted to the target; `Gameplay.Effect.AuthoritativeOnly` (§13.7) and `Gameplay.Effect.Persistent` (§14.3.2) are read from there. Effects also gain `ApplicationBlockedTags`: application fails if the target has any of them, the application-time counterpart of `ApplicationRequiredTags` and the way to author immunity. §9.1 lists the conditions under which an application fails and what a failed application leaves behind (nothing).
