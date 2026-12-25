---
"ugas-benchmark": patch
---

Make every sandbox probe that must deny a write harmless if it is not denied: it creates only a new entry under a random name, exclusively; the runner checks from outside whether that entry exists, removes exactly it and fails the probe. The Python environment's digest is checked again after the probes.
