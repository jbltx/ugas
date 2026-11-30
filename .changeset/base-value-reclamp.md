---
'ugas': patch
---

[Changed] A Base Value write is re-clamp, operate, clamp (§5.2, §5.4): the stored Base Value is first clamped to the bounds as they resolve now. A hit taken after a `MaxHealth` buff has expired is therefore visible (150 → 100 → 70) instead of being absorbed by the stale excess, while a temporary `MaxHealth` debuff with no write in between still costs nothing.
