---
"ugas-benchmark": minor
---

Add the first project, `games/ember-hollow`: a small action game pack (hero combo, dash, firebolt with a burn, grunt and brute, XP and levels, potions) with fifteen hidden scenarios, and its first six requests as project tasks: `ember-hollow-01-dash-cooldown` (a 2 s dash cooldown and a 1 s stamina regeneration pause after a dash), `ember-hollow-02-held-block` (a held block that halves damage, drains stamina and can be staggered; the game cancels it on release and when stamina runs out), `ember-hollow-03-brute-balance` (a loose balance pass graded with range checks: hits survived and time to kill), `ember-hollow-04-frostbolt` (a frost bolt that slows, and frost and fire cancelling each other), `ember-hollow-05-energy-rename` (stamina renamed to energy across the game, behaviour unchanged) and `ember-hollow-06-energy-after-block` (a playtest report: energy never comes back after a block; it starts from a planted bug).

A project step can now start from its own seed: when `steps/<nn>/seed/<pack>/entities/` exists, the step starts from it instead of the previous step's reference, as if someone else's commit had brought a bug in. The seed must still fail at least one request scenario.
