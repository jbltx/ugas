# UGAS Schema Definitions

This directory contains formal schema definitions for the Universal Gameplay Ability System (UGAS) specification. These schemas are provided in both JSON Schema and YAML formats for maximum compatibility.

## Schema Files

| Schema | JSON | YAML | Description |
|--------|------|------|-------------|
| **Gameplay Controller** | `gameplay_controller.json` | `gameplay_controller.yaml` | Schema for a Gameplay Controller (GC) configuration: the attribute sets, granted abilities, startup effects and tags a GC is created from |
| **Attribute** | `attribute.json` | `attribute.yaml` | Schema for individual attribute definitions with base values, clamping, and replication settings |
| **Attribute Set** | `attribute_set.json` | `attribute_set.yaml` | Schema for attribute collections that group related attributes |
| **Gameplay Effect** | `gameplay_effect.json` | `gameplay_effect.yaml` | Schema for effects that modify attributes, grant tags/abilities, with duration and magnitude definitions |
| **Gameplay Ability** | `gameplay_ability.json` | `gameplay_ability.yaml` | Schema for ability definitions with tag-based activation requirements and blocking rules |
| **Gameplay Tag** | `gameplay_tag.json` | `gameplay_tag.yaml` | Schema for the tag registry defining semantic state labels in hierarchical notation |
| **Input Action** | `input_action.json` | `input_action.yaml` | Schema for named semantic input intents with value types and trigger behaviors |
| **Input Action Set** | `input_action_set.json` | `input_action_set.yaml` | Schema for context-based groups of actions with tag-driven activation |
| **Input Mapping** | `input_mapping.json` | `input_mapping.yaml` | Schema for bindings between device inputs and actions, with chording, composition, and modifiers |
| **Input Modifier** | `input_modifier.json` | `input_modifier.yaml` | Schema for reusable input signal processing steps (dead zones, sensitivity, response curves) |
| **Scene** | `scene.json` | `scene.yaml` | Schema for scene composition: controller placements, regions and spawn points |
| **Snapshot** | `snapshot.json` | `snapshot.yaml` | Schema for the saved state of running Gameplay Controllers: base values, active effects, grants and region occupancy |

## Schema Format

All schemas follow standard JSON Schema (Draft 07) and YAML schema conventions:

- **JSON Schemas**: Include `$schema`, `$id`, and `title` metadata
- **YAML Schemas**: Structured for readability with inline comments
- **Cross-references**: `$ref` is used for shared definitions *within* a schema file only; each file stands alone

## Usage Examples

### Attribute Definition

```yaml
# health_attribute.yaml
Name: Health
DefaultBaseValue: 100.0
Category: Resource
Clamping:
  Min: 0
  Max: MaxHealth  # Reference to another attribute
ReplicationMode: All
Metadata:
  DisplayName: Health Points
  Description: Character's life force
  UICategory: Vital Stats
  Icon: ui/icons/health.png
```

### Gameplay Effect Definition

```yaml
# damage_effect.yaml
Name: DamageEffect
DurationPolicy: Instant
Modifiers:
  - Attribute: Health
    Operation: Add
    Magnitude:
      Type: ScalableFloat
      Value: -25.0
GrantedTags:
  - State.Damaged
GameplayCues:
  - GameplayCue.Character.Damage
```

### Gameplay Ability Definition

```yaml
# fireball_ability.yaml
Name: FireballAbility
Tags:
  AbilityTags:
    - Ability.Magic.Fireball
  ActivationRequiredTags:
    - State.CanCast
  ActivationBlockedTags:
    - State.Silenced
    - State.Stunned
  ActivationOwnedTags:
    - State.Casting
Cost: ManaCostEffect
Cooldown: FireballCooldownEffect
Metadata:
  DisplayName: Fireball
  Description: Launch a ball of fire at the target
  Icon: ui/icons/fireball.png
```

### Input Action Definition

```yaml
# fire_action.yaml
Name: Fire
ValueType: Digital
TriggerBehavior: OnPressed
ConsumeInput: true
Tags:
  ActionTags:
    - Input.Type.Combat
Metadata:
  DisplayName: Fire Weapon
  Description: Pull the trigger on the equipped weapon
  Category: Combat
```

### Input Action Set Definition

```yaml
# onfoot_action_set.yaml
Name: OnFoot
Actions:
  - Move
  - Look
  - Fire
  - Aim
  - Reload
  - Jump
  - Sprint
Priority: 0
ActivationTags:
  RequiredTags:
    - State.Alive
  BlockedTags:
    - State.InVehicle
    - State.Cutscene
InputBuffer:
  Enabled: true
  BufferWindow: 0.12
  MaxBufferSize: 2
Metadata:
  DisplayName: On Foot
```

### Input Mapping Definition

```yaml
# onfoot_pc_mapping.yaml
ActionSet: OnFoot
Platform: PC
Bindings:
  - Action: Fire
    Inputs:
      - Device: Mouse
        Input: Mouse.LeftButton

  - Action: Move
    CompositeInputs:
      Up:
        Device: Keyboard
        Input: Key.W
      Down:
        Device: Keyboard
        Input: Key.S
      Left:
        Device: Keyboard
        Input: Key.A
      Right:
        Device: Keyboard
        Input: Key.D

  - Action: Look
    Inputs:
      - Device: Mouse
        Input: Mouse.Axis.X
      - Device: Mouse
        Input: Mouse.Axis.Y
    Modifiers:
      - MouseSensitivity
```

### Input Modifier Definition

```yaml
# stick_deadzone_modifier.yaml
Name: StickDeadzone
Type: DeadZone
Params:
  InnerThreshold: 0.15
  OuterThreshold: 0.95
  DeadZoneShape: Radial
UserConfigurable: true
Metadata:
  DisplayName: Stick Dead Zone
  Description: Inner dead zone radius for analog sticks
```

### Gameplay Tag Registry

```yaml
# tag_registry.yaml
Tags:
  - Tag: State.Combat
    Description: Entity is in combat
    AllowMultiple: false

  - Tag: State.Debuff.Stunned
    Description: Entity is stunned and cannot act
    AllowMultiple: false

  - Tag: Ability.Magic.Fireball
    Description: Fireball ability identifier
    AllowMultiple: false
```

### Gameplay Controller Configuration

A controller document is a *configuration*: what a Gameplay Controller is created from. It holds no
runtime state.

```json
{
  "Name": "PlayerCharacter",
  "OwnerActor": { "ActorType": "PlayerState" },
  "AvatarActor": { "ActorType": "PlayerCharacter" },
  "AttributeSets": [
    {
      "Name": "VitalAttributes",
      "Attributes": [
        { "Name": "Health", "BaseValue": 100.0 },
        { "Name": "MaxHealth", "BaseValue": 100.0 }
      ]
    }
  ],
  "GrantedAbilities": [
    { "AbilityClass": "FireballAbility", "Level": 1, "InputID": "Ability1" }
  ],
  "StartupEffects": [
    { "EffectClass": "HealthRegenEffect" }
  ],
  "OwnedTags": ["State.Alive"],
  "ReplicationMode": "Mixed"
}
```

### Snapshot

The state of running controllers is a separate document, validated by `snapshot.json`
(spec §14). See `examples/arena_snapshot.yaml` for a save with placed, spawned and destroyed
instances.

```json
{
  "Version": 1,
  "Instances": [
    {
      "InstanceId": "player-1",
      "Controller": "PlayerCharacter",
      "AttributeSets": [
        { "Name": "VitalAttributes", "Attributes": [{ "Name": "Health", "BaseValue": 62.0 }] }
      ],
      "GrantedAbilities": [{ "AbilityClass": "FireballAbility", "Level": 1 }],
      "ActiveEffects": [
        { "Handle": 1, "EffectClass": "HealthRegenEffect", "DurationPolicy": "Infinite",
          "PeriodicState": { "PeriodElapsed": 0.4, "ExecutionCount": 12 } }
      ]
    }
  ]
}
```

## Schema Validation

### JSON Schema Validation

Using Python:
```python
import json
import jsonschema

# Load schema and data
with open('schemas/gameplay_effect.json') as f:
    schema = json.load(f)

with open('my_effect.json') as f:
    data = json.load(f)

# Validate
jsonschema.validate(data, schema)
```

Using Node.js (with `ajv`):
```javascript
const Ajv = require('ajv');
const ajv = new Ajv();

const schema = require('./schemas/gameplay_effect.json');
const data = require('./my_effect.json');

const validate = ajv.compile(schema);
const valid = validate(data);

if (!valid) console.log(validate.errors);
```

### YAML Schema Validation

YAML files can be validated by loading them and comparing against the schema structure, or by converting to JSON and using JSON Schema validation.

## Specification Reference

These schemas are based on the **Universal Gameplay Ability System Specification %%UGAS_VERSION%%**, particularly:

- **Section 4**: Gameplay Controller - `gameplay_controller.{json,yaml}`
- **Section 5**: Attributes - `attribute.{json,yaml}`
- **Section 6**: Attribute Sets - `attribute_set.{json,yaml}`
- **Section 7**: Gameplay Tags - `gameplay_tag.{json,yaml}`
- **Section 8**: Gameplay Abilities - `gameplay_ability.{json,yaml}`
- **Section 9**: Gameplay Effects - `gameplay_effect.{json,yaml}`
- **Section 11**: Input Integration - `input_action.{json,yaml}`, `input_action_set.{json,yaml}`, `input_mapping.{json,yaml}`, `input_modifier.{json,yaml}`
- **Section 14**: State Persistence - `snapshot.{json,yaml}`
- **Section 18**: Scene Composition - `scene.{json,yaml}`
- **Appendix B**: Complete Schema Reference

## Notes

1. **Single Source of Truth**: `SPEC.adoc` is the authoritative specification; these schemas are the single definition of field names, types, defaults and conditional requirements, and the spec reproduces them in Appendix B rather than restating them.

2. **Format Choice**:
   - Use JSON schemas for strict validation in programming contexts
   - Use YAML schemas for human-readable configuration files

3. **Closed schemas**: Every object sets `additionalProperties: false`, so an unknown or misspelt field is an error. Title-specific data goes in the places the schemas open for it — `Metadata`, a task's engine-defined `Params` — or in separate files, not in extra properties.

4. **Versioning**: Schema files follow the UGAS specification version: each release publishes its schemas under its own versioned URL, which is what a data file's `$schema` names, and the schemas of a release are never modified afterwards. Each pair of twins (`.json` / `.yaml`) is kept identical; CI compares them.

## License

These schemas are part of the UGAS specification and follow the same license as the parent repository.
