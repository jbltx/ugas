---
'ugas': patch
---

[Changed] Every document property name is lowerCamelCase, a document may name its type with `kind`, and `@ugas/spec` ships `longForm` and the `ugas-migrate` converter.
**Breaking for authored data:** every property name is lowerCamelCase (`durationPolicy`, `grantedTags`, `ownerActorId`); an attribute's `min` and `max` replace `Clamping`, an ability's tag lists sit at its top level, and a controller's `GrantedAbilities` is `abilities`. `kind` is new and optional, and `longForm(document, type)` expands every short form for a tool that reads the YAML itself. Convert a folder of data with `npx -p @ugas/spec ugas-migrate <folder>`; `npx -p @ugas/spec ugas-migrate --check <folder>` changes nothing and exits 1 when a file would change. The converter never adds `kind` and does not touch `$schema` URLs: change the version in them yourself, as before.
