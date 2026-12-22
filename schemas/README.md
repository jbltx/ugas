# UGAS Schema Definitions

This directory contains formal schema definitions for the Universal Gameplay Ability System (UGAS) specification. These schemas are provided in both JSON Schema and YAML formats for maximum compatibility.

## Schema Files

| Schema | JSON | YAML | Description |
|--------|------|------|-------------|
| **Gameplay Controller** | `gameplay_controller.json` | `gameplay_controller.yaml` | Interface schema for the Gameplay Controller (GC), the central hub managing abilities, effects, attributes, and tags |
| **Attribute Set** | `attribute_set.json` | `attribute_set.yaml` | Schema for attribute collections that group related attributes. Each attribute (base value, clamping, replication settings) is written as a member of a set; there is no attribute document |
| **Gameplay Effect** | `gameplay_effect.json` | `gameplay_effect.yaml` | Schema for effects that modify attributes, grant tags/abilities, with duration and magnitude definitions |
| **Curve** | `curve.json` | `curve.yaml` | Schema for a named table of points that a ScalableFloat magnitude reads at the effect's level |
| **Gameplay Ability** | `gameplay_ability.json` | `gameplay_ability.yaml` | Schema for ability definitions with tag-based activation requirements and blocking rules |
| **Gameplay Tag** | `gameplay_tag.json` | `gameplay_tag.yaml` | Schema for the tag registry defining semantic state labels in hierarchical notation |
| **Input Action** | `input_action.json` | `input_action.yaml` | Schema for named semantic input intents with value types and trigger behaviors |
| **Input Action Set** | `input_action_set.json` | `input_action_set.yaml` | Schema for context-based groups of actions with tag-driven activation |
| **Input Mapping** | `input_mapping.json` | `input_mapping.yaml` | Schema for bindings between device inputs and actions, with chording, composition, and modifiers |
| **Input Modifier** | `input_modifier.json` | `input_modifier.yaml` | Schema for reusable input signal processing steps (dead zones, sensitivity, response curves) |
| **Scene** | `scene.json` | `scene.yaml` | Schema for a scene: controller placements, regions and spawn points |

### State Documents

A runtime writes these and no author does (§14). They describe a save, not gameplay data.

| Schema | JSON | YAML | Description |
|--------|------|------|-------------|
| **GC Snapshot** | `gc_snapshot.json` | `gc_snapshot.yaml` | The saved state of one Gameplay Controller: Base Values, effect records, grants, region memberships and its random streams (§14.2, §14.3) |
| **World Save** | `world_save.json` | `world_save.yaml` | The saved state of a world: its clock, every instance in creation order with its anchor and its snapshot (§14.6). It repeats the `gc_snapshot` body, and `scripts/compare_schema_definitions.py` checks the copy is equal |

## Schema Format

All schemas follow standard JSON Schema (Draft 07) and YAML schema conventions:

- **JSON Schemas**: Include `$schema`, `$id`, and `title` metadata
- **YAML Schemas**: Structured for readability with inline comments
- **Cross-references**: Use `$ref` for shared definitions within schemas

## Usage Examples

### Attribute Definition

```yaml
# One attribute, as an attribute set lists it (see examples/vital_stats_attribute_set.yaml)
name: Health
defaultBaseValue: 100.0
category: Resource
min: 0
max: MaxHealth  # Reference to another attribute
replicationMode: All
metadata:
  displayName: Health Points
  description: Character's life force
  uiCategory: Vital Stats
  icon: ui/icons/health.png
```

### Gameplay Effect Definition

```yaml
# damage_effect.yaml
name: DamageEffect
durationPolicy: Instant
modifiers:
  - attribute: Health
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -25.0
grantedTags:
  - State.Damaged
gameplayCues:
  - GameplayCue.Character.Damage
metadata:
  displayName: Damage
  description: Deals 25 damage
```

### Gameplay Ability Definition

```yaml
# fireball_ability.yaml
name: FireballAbility
abilityTags:
  - Ability.Magic.Fireball
activationRequiredTags:
  - State.CanCast
activationBlockedTags:
  - State.Silenced
  - State.Stunned
activationOwnedTags:
  - State.Casting
cost: ManaCostEffect
cooldown: FireballCooldownEffect
metadata:
  displayName: Fireball
  description: Launch a ball of fire at the target
  icon: ui/icons/fireball.png
```

### Input Action Definition

```yaml
# fire_action.yaml
name: Fire
valueType: Digital
triggerBehavior: OnPressed
consumeInput: true
tags:
  actionTags:
    - Input.Type.Combat
metadata:
  displayName: Fire Weapon
  description: Pull the trigger on the equipped weapon
  category: Combat
```

### Input Action Set Definition

```yaml
# onfoot_action_set.yaml
name: OnFoot
actions:
  - Move
  - Look
  - Fire
  - Aim
  - Reload
  - Jump
  - Sprint
priority: 0
activationTags:
  requiredTags:
    - State.Alive
  blockedTags:
    - State.InVehicle
    - State.Cutscene
inputBuffer:
  enabled: true
  bufferWindow: 0.12
  maxBufferSize: 2
metadata:
  displayName: On Foot
```

### Input Mapping Definition

```yaml
# onfoot_pc_mapping.yaml
actionSet: OnFoot
platform: PC
bindings:
  - action: Fire
    inputs:
      - device: Mouse
        input: Mouse.LeftButton

  - action: Move
    compositeInputs:
      up:
        device: Keyboard
        input: Key.W
      down:
        device: Keyboard
        input: Key.S
      left:
        device: Keyboard
        input: Key.A
      right:
        device: Keyboard
        input: Key.D

  - action: Look
    inputs:
      - device: Mouse
        input: Mouse.Axis.X
      - device: Mouse
        input: Mouse.Axis.Y
    modifiers:
      - MouseSensitivity
```

### Input Modifier Definition

```yaml
# stick_deadzone_modifier.yaml
name: StickDeadzone
type: DeadZone
params:
  innerThreshold: 0.15
  outerThreshold: 0.95
  deadZoneShape: Radial
userConfigurable: true
metadata:
  displayName: Stick Dead Zone
  description: Inner dead zone radius for analog sticks
```

### Gameplay Tag Registry

```yaml
# tag_registry.yaml
tags:
  - tag: State.Combat
    description: Entity is in combat
    allowMultiple: false

  - tag: State.Debuff.Stunned
    description: Entity is stunned and cannot act
    allowMultiple: false

  - tag: Ability.Magic.Fireball
    description: Fireball ability identifier
    allowMultiple: false
```

### Gameplay Controller Configuration

What a controller is created from (§4.6). It holds no saved state: a snapshot of a
running controller is a `gc_snapshot` document (§14.2).

```json
{
  "name": "GC_PlayerCharacter",
  "ownerActor": {
    "actorId": "player_001",
    "actorType": "PlayerState"
  },
  "avatarActor": {
    "actorId": "character_001",
    "actorType": "PlayerCharacter"
  },
  "attributeSets": [
    {
      "name": "VitalAttributes",
      "attributes": [
        {
          "name": "Health",
          "baseValue": 100.0
        },
        {
          "name": "MaxHealth",
          "baseValue": 100.0
        }
      ]
    }
  ],
  "abilities": [
    {
      "abilityClass": "FireballAbility",
      "level": 1,
      "inputId": "Ability1"
    }
  ],
  "startupEffects": [
    {
      "effectClass": "GE_HealthRegen"
    },
    {
      "effectClass": "GE_Armor",
      "level": 2
    }
  ],
  "ownedTags": [
    "State.Alive"
  ],
  "replicationMode": "Mixed"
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
- **Section 14**: State Persistence - `gc_snapshot.{json,yaml}`, `world_save.{json,yaml}`
- **Appendix B**: Complete Schema Reference

## Notes

1. **Single Source of Truth**: While SPEC.md contains the authoritative specification, these machine-readable schemas enable automated validation and tooling.

2. **Format Choice**:
   - Use JSON schemas for strict validation in programming contexts
   - Use YAML schemas for human-readable configuration files

3. **Extensions**: Implementations may extend these schemas with additional properties while maintaining backward compatibility with the core specification.

4. **Versioning**: Schema files follow the UGAS specification version. Any breaking changes will result in new schema files with version suffixes.

## License

These schemas are part of the UGAS specification and follow the same license as the parent repository.
