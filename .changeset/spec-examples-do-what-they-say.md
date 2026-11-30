---
'ugas': patch
---

[Fixed] Four spec examples now do what their prose claims. §9.7 `GE_Burning` declares a `Period`, so it is a damage-over-time effect; without one its `-10` Health was a temporary modifier that came back at expiry. §8.5 `GE_Fireball_Cost` derives its magnitude from the caster's `ManaCostMultiplier`, so the Mana Efficiency buff actually lowers the cost. §16.3 drops `GE_Passive_EliteHunter`, which used `ApplicationRequiredTags` as if it were re-evaluated per hit, and folds the +15% vs. elites into `ExecCalc_ARPGDamage` beside Vulnerability (a `GE_Gem_Ruby` keeps the bucket arithmetic unchanged). §15.3 `GA_Fireball` no longer calls `CommitAbility()` from `ActivateAbility`: the runtime commits before the ability runs (§8.4), and the example no longer lists `State.Stunned` under `CancelAbilitiesWithTags`.
