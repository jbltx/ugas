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

UGAS entities are authored as JSON or YAML and validated against the JSON Schemas in `schemas/`. Tools read YAML under either YAML 1.1 or YAML 1.2, and the two versions read some plain (unquoted) scalars differently without any error. A UGAS YAML document MUST therefore read the same under YAML 1.1 and the YAML 1.2 core schema. A plain scalar, as a value or as a key, MUST NOT be one of these:

- a YAML 1.1 boolean word that YAML 1.2 reads as a string: `yes`, `no`, `on`, `off`, `y`, `n`, in any case (`Y` is `true` in some 1.1 parsers, which is why curve points are `{In, Out}`, see §9.4.2);

- an integer with a leading zero (`010` is 8 in 1.1 and 10 in 1.2) or with an underscore (`1_0`), or a sexagesimal number (`1:30`);

- a binary (`0b1`), octal (`0o17`) or signed hexadecimal (`-0x1F`) integer;

- a float whose exponent has no sign (`1e3`) or that starts with a sign and a dot (`+.5`);

- a date or timestamp (`2001-12-14`);

- `=`, or a merge key `<<`.

A string that looks like one of these is written in quotes (`'010'`, `"yes"`). Plain decimal integers, decimal floats, `0x` hexadecimal, `true`/`false`, `null`/`~`, `.inf` and `.nan` read the same in both versions. JSON documents are unaffected. `scripts/check_yaml_portability.py` checks a YAML document against this rule.

### 1.4 Normative References

- RFC 2119: Key words for use in RFCs to Indicate Requirement Levels

- IEEE 754: Standard for Floating-Point Arithmetic

- JSON Schema: Draft-07 (the dialect the published UGAS schemas declare in their `$schema`)

- YAML 1.2 Specification, and YAML 1.1 for the portable subset in §1.3
