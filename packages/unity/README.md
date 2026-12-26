# UGAS for Unity

[![Unity](https://img.shields.io/badge/Unity-6000.3%2B-black?logo=unity)](https://unity.com)
[![Core conformance](https://img.shields.io/badge/core%20conformance-passing-brightgreen)](ci/conformance~/README.md)
[![Behaviour conformance](https://img.shields.io/badge/behaviour%20conformance-passing-brightgreen)](ci/conformance~/README.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

A Unity implementation of [UGAS](https://github.com/jbltx/ugas), the Universal Gameplay Ability
System: attributes, gameplay tags, effects and abilities, driven by data you author as
ScriptableObjects.

- **Unity-native.** Definitions are ScriptableObjects, and a `UgasController` MonoBehaviour runs them.
- **Spec-conformant.** Passes every core, behaviour and engine scenario of the UGAS conformance corpus at the same commit.
- **Imports spec packs.** Drop in UGAS genre packs (YAML) and get ready-to-use assets.
- **Optional DOTS/Burst backend.** Uses the same aggregation kernel, so results are identical.

## Installation

Requires **Unity 6000.3** or newer. In **Package Manager ▸ + ▸ Add package from git URL**:

```
https://github.com/jbltx/ugas.git?path=packages/unity
```

Or in `Packages/manifest.json`:

```json
{ "dependencies": { "com.jbltx.ugas": "https://github.com/jbltx/ugas.git?path=packages/unity" } }
```

## Quick start

```csharp
using Jbltx.Ugas.Runtime;
using UnityEngine;

var gc = new GameObject("Hero").AddComponent<UgasController>();
gc.RegisterAttributeSet(new RuntimeAttributeSet(heroAttributes));
gc.FindAttribute("Strength").BaseValue = 50f;

gc.ApplyEffect(mainStatEffect);   // +1% WeaponDamage per Strength ("MainStat" channel)
gc.ApplyEffect(fireSwordEffect);  // +20% WeaponDamage ("DamageBonuses" channel)

// 10 × 1.50 × 1.20
Debug.Log(gc.GetCurrentValue("WeaponDamage")); // 18
```

In a scene, assign a `GameplayControllerConfig` asset to the controller instead. It sets everything
up on `Awake`.

## Importing spec packs

Use **Assets ▸ UGAS ▸ Import Spec Pack…** and pick a genre pack folder, such as `genres/rpg` from the
[spec repo](https://github.com/jbltx/ugas). Each entity becomes the matching asset. A single entity
renamed to `*.ugasentity` is imported the same way.

## Features

| Area | Spec | Status |
| --- | --- | --- |
| Attributes: base/current values, modifier channels, clamping | §5, §6 | ✅ |
| Gameplay tags: hierarchy, ref-counting, queries | §7 | ✅ |
| Abilities: lifecycle, activation checks, cost, cooldown | §8 | ✅ |
| Effects: instant, duration, infinite, periodic; parallel, sequence, merge | §9 | ✅ |
| Ability tasks | §10 | ✅ |
| Gameplay cues | §12 | ✅ |
| State persistence (snapshots) | §14 | ✅ |
| DOTS/Burst backend | — | 🚧 Scaffold |
| Networking and prediction | §13 | 🚧 Prediction client (`PredictionClient`); no replication transport |

## Documentation

The manual and API reference are at **[jbltx.com/ugas-unity](https://www.jbltx.com/ugas-unity/)**. Every page
is also plain Markdown (replace `.html` with `.md` in its URL, or append `.md` to it), and agents can start from
[`llms.txt`](https://www.jbltx.com/ugas-unity/llms.txt) or [`llms-full.txt`](https://www.jbltx.com/ugas-unity/llms-full.txt).

- [Architecture](Documentation~/manual/architecture.md): package layout, backends, the aggregation pipeline.
- [Effect timing and persistence](Documentation~/manual/timing-and-persistence.md): time resolution and snapshot guarantees.
- [Conformance](ci/conformance~/README.md): running the spec's conformance corpus.
- [Changelog](CHANGELOG.md)

## Development

Open [`ci/UnityProject~`](ci/UnityProject~) in Unity. It embeds this package, and the tests appear in
**Window ▸ General ▸ Test Runner**. To check spec conformance:

```sh
ci/conformance~/run.sh
```

To build and preview the docs site locally (needs the .NET 10 SDK and Node 20+, no Unity):

```sh
Documentation~/build.sh --serve
```

The package lives in `packages/unity` of the [UGAS spec repo](https://github.com/jbltx/ugas), and the conformance
corpus is read from that repo's root. Version tags are `unity/vX.Y.Z`, on the commit that bumps `package.json`.

CI validates the package structure on every push to `packages/unity`. The Unity test job runs manually, because it
needs license secrets.

## License

[MIT](LICENSE)
