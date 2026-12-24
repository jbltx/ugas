---
"ugas-benchmark": patch
---

The arcade-taxi cue checks no longer compare effect names, so the brief no longer asks for `GE_Boost` and `GE_Fare`. It now states the cues as behaviour: the looping boost cue lasts as long as the speed bonus, and each drop off fires the fare cue once.
