---
'ugas': patch
---

[Fixed] A scene unload removes what the scene's load created and nothing else (§18.3): its spawn points, the instances of its placements that the host has not detached, then its regions, whose surviving members leave as by an exit. It is one request in the queue of destructions; a deferred unload tells the host once when it has completed, and a world load accepted while it is queued drops it. A scene load does not instantiate a placement whose `InstanceId` an existing GC holds, and tells its host which ones it did not instantiate. Loading a scene that is loaded does nothing. A world capture is refused while the world holds no scene (§14.2).

[Added] A host may detach a placed instance from its scene, so that the scene's unload does not destroy it (§18.3). Detachment is not saved.

[Changed] A world save entry with `Controller` is created from it and its `Team`, also when the scene has a placement of its `InstanceId`; that placement is then not instantiated (§14.6 rule 2). A loader no longer ignores `Controller` and `Team` there. A world save does not restore the `StartupTags` effect and `PlayerIndex` of the instance of a placement of another scene than the one it names, detached or not (§14.1).

[Changed] The GC a spawn produces is the instance of no placement (§18.4); it is no longer itself a Placement.

[Changed] A streamed chunk does not resume its captured state when it reloads by itself (§18.5): the title saves before the unload and restores into the instances the reload creates.
