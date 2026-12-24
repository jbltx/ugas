## 1. Introduction

### 1.1 Purpose and Scope

The Universal Gameplay Ability System (UGAS) is an open, engine-agnostic specification designed to standardize gameplay logic across game engines and runtime environments. This specification defines the architecture, data structures, and behavioral contracts required to implement a consistent ability system that can be deployed on any game engine or custom runtime, including Unreal Engine, Unity, and Godot.

The scope of this specification includes:

- Numeric gameplay state representation (Attributes)

- Semantic state labeling (Gameplay Tags)

- Action definition and execution (Gameplay Abilities)

- State mutation mechanisms (Gameplay Effects)

- Asynchronous execution patterns (Ability Tasks)

- Input integration: actions, action sets, mappings and modifiers (§11)

- Client feedback systems (Gameplay Cues)

- Network synchronization protocols

- State persistence: snapshot and restoration of a Gameplay Controller (§14)

- World and spatial model: positions, range, areas, regions and perception (§17)

- Scene composition: placements, spawn points and regions (§18)

This specification does NOT define:

- Rendering or audio implementation details

- Physics engine integration specifics

- Platform-specific memory management

- User interface implementation

### 1.2 Design Philosophy

The UGAS specification is founded on three core principles:

*Decoupled Gameplay Logic*

Traditional gameplay programming relies on imperative state changes within character classes, leading to tightly coupled code where a single modification to a health variable must manually notify UI elements, sound systems, and networking layers. UGAS shifts this paradigm toward a reactive, data-driven architecture where the Actor is merely an avatar—a spatial representation—while the Gameplay Controller (GC) serves as the authoritative state container.

*Reactive, Data-Driven Architecture*

All state changes flow through a single mutation layer (Gameplay Effects), ensuring that every modification to the game state is tracked, predicted, and synchronized. This approach eliminates expensive per-frame polling of UI elements or AI state machines in favor of event-driven notifications.

*Cross-Platform Interoperability*

By defining gameplay rules as deterministic, replicable operations on abstract data structures, UGAS enables a unified framework that can be implemented across diverse execution environments. A GC can exist as a C++ component in Unreal Engine, a Data-Oriented Technology Stack (DOTS) entity in Unity, or a scripted component in Godot.

### 1.3 Document Conventions

#### Notation

This specification uses the following notational conventions:

- *Mathematical Notation*: Standard mathematical symbols for summation (Σ), product (Π), and set operations (∈, ⊆, ∩, ∪)

- *Pseudocode*: Language-agnostic pseudocode for algorithm descriptions

- *Interface Definitions*: Abstract interface declarations using TypeScript-like syntax

#### Requirement Levels

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in RFC 2119.

| Keyword | Meaning |
|----|----|
| MUST / REQUIRED / SHALL | Absolute requirement of the specification |
| MUST NOT / SHALL NOT | Absolute prohibition |
| SHOULD / RECOMMENDED | Valid reasons may exist to ignore, but implications must be understood |
| SHOULD NOT / NOT RECOMMENDED | Valid reasons may exist to implement, but implications must be understood |
| MAY / OPTIONAL | Truly optional; interoperability must be ensured |

#### Data Formats

UGAS entities are authored as JSON or YAML and validated against the JSON Schemas in `schemas/`. Names of document properties are lowerCamelCase (`durationPolicy`, `grantedTags`); enum values, tag segments, attribute names and entity names are PascalCase (`HasDuration`, `State.Stunned`, `Health`, `GE_Burn`); names of runtime state and operations in pseudo-code are PascalCase and are not part of the data format. Tools read YAML under either YAML 1.1 or YAML 1.2, and the two versions read some plain (unquoted) scalars differently without any error. A UGAS YAML document MUST therefore read the same under YAML 1.1 and the YAML 1.2 core schema. A plain scalar, as a value or as a key, MUST NOT be one of these:

- a YAML 1.1 boolean word that YAML 1.2 reads as a string: `yes`, `no`, `on`, `off`, `y`, `n`, in any case (`Y` is `true` in some 1.1 parsers, which is why curve points are `{in, out}`, see §9.4.2);

- an integer with a leading zero (`010` is 8 in 1.1 and 10 in 1.2) or with an underscore (`1_0`), or a sexagesimal number (`1:30`);

- a binary (`0b1`), octal (`0o17`) or signed hexadecimal (`-0x1F`) integer;

- a float whose exponent has no sign (`1e3`) or that starts with a sign and a dot (`+.5`);

- a date or timestamp (`2001-12-14`);

- `=`, or a merge key `<<`.

A string that looks like one of these is written in quotes (`'010'`, `"yes"`). Plain decimal integers, decimal floats, `0x` hexadecimal, `true`/`false`, `null`/`~`, `.inf` and `.nan` read the same in both versions. JSON documents are unaffected. `scripts/check_yaml_portability.py` checks a YAML document against this rule.

#### Document Type

Each document names its type with the root property `kind`, whose value is fixed per type: `AttributeSet` (`attribute_set`), `TagRegistry` (`gameplay_tag`), `GameplayEffect` (`gameplay_effect`), `GameplayAbility` (`gameplay_ability`), `GameplayController` (`gameplay_controller`), `Curve` (`curve`), `Scene` (`scene`), `InputAction` (`input_action`), `InputActionSet` (`input_action_set`), `InputMapping` (`input_mapping`), `InputModifier` (`input_modifier`), `GCSnapshot` (`gc_snapshot`) and `WorldSave` (`world_save`). Three types also take a short value: `Effect` is `GameplayEffect`, `Ability` is `GameplayAbility` and `Controller` is `GameplayController`; a short value stands for the long one (see Short Forms below). No other type has one. `kind` is optional. When it is present, it decides the type. A document with no `kind` is typed by its `$schema`, the URL of its schema. A runtime does not validate a document against the URL in `$schema`. When a document has both, the document is read as its `kind`; when its `$schema` is not the canonical URL of that `` kind’s schema (`https://ugas.jbltx.com/<version>/schemas/<type>.json ``, any version), because it names another type or is not a canonical URL at all, a tool SHOULD report the mismatch as a note and MUST NOT refuse the document for it. A `kind` that is no known type, or that names another type than the one the document’s place expects, is refused, even with a valid `$schema`; a standalone file has no such place, so its `kind` is its type. A document embedded in another (a configuration in a scenario’s world, a snapshot in a world save) is read as the type its place expects; a file that has neither `kind` nor `$schema` is refused. `$schema` is what pins the spec version of a file; a file typed only by `kind` pins none.

An Attribute Set, a Gameplay Effect, a Gameplay Ability and a Gameplay Controller MAY write `description` at their root: it is the short form of `metadata.description`, and a document does not write both. A tag registry MAY write a `name` and a `description` (§7.6). Other types take no root `description`.

#### Short Forms

The long form is the canonical form of a document. Each short form the format has is listed once below, with the long form it stands for and the section that describes it.

| Short form | Long form | Section |
|----|----|----|
| A number for a magnitude, a `duration` or an area `radius`: `25` | `{type: ScalableFloat, value: 25}` | §9.4.2, §17.3 |
| A number for `period`: `period: 1` | `period: {period: 1}` | §9.3 |
| No `durationPolicy` | `durationPolicy: HasDuration` when the effect has a `duration`, else `durationPolicy: Instant` (`Infinite` is always written) | §9.2 |
| A string for an `attributeSets`, `abilities` or `startupEffects` entry of a controller, or a `startupEffects` entry of a scene placement: `- GE_Regen` | The entry with only `name`, `abilityClass` or `effectClass`: `- effectClass: GE_Regen` | §4.6, §18.2 |
| A string for a `tags` entry of a tag registry: `- State.Stunned` | `- tag: State.Stunned` | §7.6 |
| An ability’s `effects` list | A `tasks` list with one `ApplyEffectToOwner` or `ApplyEffectToTarget` task per entry | §8.7 |
| A root `description` | `metadata.description` | §1.3 |
| An Attribute reference written `Set.Attribute` | The Attribute’s name alone; the reference check still refuses a set that does not declare it (§6.5) | §6.5 |
| `kind: Effect`, `kind: Ability`, `kind: Controller` | `kind: GameplayEffect`, `kind: GameplayAbility`, `kind: GameplayController` | §1.3 |

Where a short form and its long form are written under different keys (a root `description` and `metadata.description`; an ability’s `effects` and `tasks`), a document writes one of them: a document with both is invalid.

Normalization rewrites a document into its canonical form by this table and changes nothing else. The rules of this specification are stated over the canonical form. An implementation that reads authored documents MUST read each short form as the long form the table gives. The normalization corpus (`conformance/normalization`, tier `format`) tests this.

> [!NOTE]
> Tools may accept other spellings that authors commonly guess, rewrite them into the format and report them. Those spellings are not part of the format: a schema refuses them. The normalization corpus lists them under tier `tolerated`.

### 1.4 Normative References

- RFC 2119: Key words for use in RFCs to Indicate Requirement Levels

- IEEE 754: Standard for Floating-Point Arithmetic

- JSON Schema: Draft-07 (the dialect the published UGAS schemas declare in their `$schema`)

- YAML 1.2 Specification, and YAML 1.1 for the portable subset in §1.3
