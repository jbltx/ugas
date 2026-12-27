We're calling the hero's stamina "energy" from now on. Please rename it everywhere in the game data, so nothing is called stamina any more.

- The attribute `Stamina` becomes `Energy`, and `StaminaRegenRate` becomes `EnergyRegenRate`.
- The regeneration effect becomes `GE_EnergyRegen`, the short pause after a dash becomes `GE_EnergyRegenPause`, and its tag `State.StaminaRegenPaused` becomes `State.EnergyRegenPaused`.
- Every effect and ability that spends, drains, refills or pauses stamina now does it to energy, with the same numbers.

Nothing should play differently: same costs, same drain while blocking, same regeneration and same pause after a dash. Everything else stays as it is.
