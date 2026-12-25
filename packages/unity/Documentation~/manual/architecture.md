# Architecture

```
Runtime/                         Jbltx.Ugas.Runtime (always compiled)
├── Kernel/                      Shared, Burst-compatible §5 aggregation math (ModifierSample, AttributeKernel)
├── Definitions/                 ScriptableObject definitions (the data model)
│   ├── AttributeSetDefinition       §6
│   ├── GameplayEffectDefinition     §9
│   ├── GameplayAbilityDefinition    §8
│   ├── GameplayTagRegistry          §7
│   └── GameplayControllerConfig     §4
├── Tags/                        Interned GameplayTag handles + hierarchical container (§7)
├── Engine/                      Live instances + UgasController : MonoBehaviour (§4)
│   ├── RuntimeAttribute / RuntimeAttributeSet
│   ├── ActiveGameplayEffect (pooled) / GameplayEffectsSystem (§9)
│   ├── GameplayAbility (lifecycle, §8)
│   └── UgasController
├── Abilities/                   AbilityState machine + IAbilityTask and the core tasks, WaitAny included (§8/§10)
└── Networking/                  Non-goal stub (§13)

Dots/                            Jbltx.Ugas.Dots (compiled ONLY when com.unity.entities present)
├── UgasDotsComponents.cs        IComponentData / IBufferElementData mirrors
└── AttributeAggregationSystem   Burst ISystem + IJobEntity calling the SAME kernel

Editor/                          Jbltx.Ugas.Editor (editor-only)
└── Import/                      ScriptedImporter (.ugasentity) + spec→SO mapper + "Import Spec Pack…" menu
```

### Why this shape

- **Definitions are ScriptableObjects.** Unity serializes them to `.asset` YAML and gives you
  inspectors for free, so there is no runtime YAML/JSON parser.
- **Spec packs are imported, not parsed at runtime.** The editor `UgasSpecImporter` (a
  `ScriptedImporter` on the `.ugasentity` extension) converts a spec entity file into the matching SO.
  The YAML reader and the spec→SO mapping live entirely in the editor assembly.
- **The runtime uses engine idioms.** `UgasController : MonoBehaviour` owns the live attribute/effect/
  ability instances and ticks them from `Update`. Tags are interned to `int` handles (no string
  compares); modifier aggregation is struct-based and allocation-free; active-effect records are
  pooled.

## Two backends (managed + DOTS)

Both backends call the **same shared kernel** (`AttributeKernel`), so results are identical — only
performance differs.

| Backend | When | Packages |
| --- | --- | --- |
| **Managed** (default) | always available | none |
| **DOTS/Burst** | auto-selected when compiled in | `com.unity.entities`, `com.unity.burst` |

The DOTS path is a **soft dependency**. The mechanism:

- `Jbltx.Ugas.Dots.asmdef` references `Unity.Entities`/`Unity.Burst`/`Unity.Collections`, declares
  `versionDefines` mapping `com.unity.entities` → `UGAS_DOTS` (and `com.unity.burst` → `UGAS_BURST`),
  and sets `"defineConstraints": ["UGAS_DOTS"]`. Because version-defines are evaluated **before**
  define-constraints, the assembly compiles when Entities is present and is **excluded entirely** when
  it is absent — so its `Unity.Entities` references never cause errors in a project without DOTS.
- The main runtime guards any Burst-specific usage behind `#if UGAS_BURST` and exposes
  `UgasBackend.Active` to report which path is in effect.
- `package.json` lists **neither** Entities nor Burst under `dependencies`.

## The modifier-aggregation pipeline (§5)

`AttributeKernel.Aggregate` implements the spec pipeline exactly:

```
CurrentValue = clamp( ( Base + Σ Add ) × Π_channels( 1 + Σ (f − 1) ) + Σ AddPost, Min, Max )
```

with `Override` (highest `Priority`; last-applied on tie) replacing the result before clamping.
A `Multiply` magnitude `f` is a factor (`1.2` = +20%, `1` = no change). **Same-channel `Multiply` bonuses (`f − 1`) sum** (two `1.2` → ×1.40; a channel of one modifier, or no channel, is `f`); **different channels multiply**
(×1.40 and ×1.30 → ×1.82). Channels are interned to ints; the kernel is span-based and allocation-free
so the identical code runs in the managed path and inside Burst jobs.
