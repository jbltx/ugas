---
'ugas': patch
---

[Changed] All 11 entity schemas are closed: every object level sets `additionalProperties: false`, so a misspelt or invented key is rejected instead of ignored (`Modifers`, `Chanel`, `DerivedFrom`, an attribute-level `Description`, `Duration: -1` on a controller's active effect). `$schema` is an accepted top-level key. Every tag array in the effect, ability, controller, scene and input schemas uses the registry's tag pattern. **Breaking for authored data:** keys the schemas do not define must be removed or moved (an attribute's description belongs under `Metadata.Description`).
