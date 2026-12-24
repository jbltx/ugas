---
"ugas-benchmark": minor
---

Fix the mage-duel fixture to use the core task type `ApplyEffectToOwner`, so its reference and `burn-parallel` break run for real. Breaks can now expect a behaviour status and error code instead of failing checks. Add the `invented-task-type` break for mage-duel.
