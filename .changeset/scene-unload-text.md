---
'ugas': patch
---

[Fixed] A scene unload removes what the scene's load created and nothing else (§18.3): its spawn points, the instances of its placements that the host has not detached, then its regions, whose surviving members leave as by an exit. It is one request in the queue of destructions; a deferred unload tells the host once when it has completed. A scene load does not instantiate a placement whose `InstanceId` an existing GC holds. A world capture is refused while the world holds no scene (§14.2).
