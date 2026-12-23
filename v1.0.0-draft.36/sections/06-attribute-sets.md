## 6. Attribute Sets

### 6.1 Purpose and Composition

An Attribute Set is a logical container grouping related Attributes. Attribute Sets provide:

- *Modularity*: Actors can mix and match sets based on capabilities

- *Organization*: Related Attributes are defined together

- *Reusability*: Common sets can be shared across Actor types

- *Serialization Boundary*: Sets define units for save/load operations

### 6.2 Set Registration with GC

Attribute Sets MUST be registered with an GC before use:

``` typescript
/**
 * Registers an attribute set with this GC.
 * @param attributeSet - The set to register
 */
GC.RegisterAttributeSet(attributeSet: AttributeSet): void;

/**
 * Unregisters an attribute set from this GC.
 * @param attributeSet - The set to unregister
 */
GC.UnregisterAttributeSet(attributeSet: AttributeSet): void;

/**
 * Retrieves a registered attribute set by type.
 * @returns The attribute set, or null if not registered
 */
GC.GetAttributeSet<T extends AttributeSet>(): T | null;
```

A GC holds an Attribute only as a member of a registered set. A controller configuration lists the sets it registers (§4.2), and nothing else gives it an Attribute. An Attribute is therefore authored inside the set that owns it: there is no schema for an Attribute as a document of its own, and the `attributes` of the Attribute Set schema are the definition of §5.7.

### 6.3 Modular Design Patterns

#### Combat Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "CombatAttributeSet"
attributes:
  - name: "Health"
    defaultBaseValue: 100.0
    category: Resource
    min: 0.0
    max: "MaxHealth"

  - name: "MaxHealth"
    defaultBaseValue: 100.0
    category: Statistic
    min: 1.0

  - name: "Mana"
    defaultBaseValue: 50.0
    category: Resource
    min: 0.0
    max: "MaxMana"

  - name: "MaxMana"
    defaultBaseValue: 50.0
    category: Statistic
    min: 0.0

  - name: "AttackPower"
    defaultBaseValue: 10.0
    category: Statistic

  - name: "Defense"
    defaultBaseValue: 5.0
    category: Statistic
```

#### Movement Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "MovementAttributeSet"
attributes:
  - name: "MoveSpeed"
    defaultBaseValue: 600.0
    category: Statistic
    min: 0.0

  - name: "JumpVelocity"
    defaultBaseValue: 800.0
    category: Statistic

  - name: "GravityScale"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "AirControl"
    defaultBaseValue: 0.5
    category: Statistic
    min: 0.0
    max: 1.0
```

#### Vehicle Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "VehicleAttributeSet"
attributes:
  - name: "EngineTorque"
    defaultBaseValue: 500.0
    category: Statistic

  - name: "MaxSpeed"
    defaultBaseValue: 200.0
    category: Statistic

  - name: "TireGrip"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "Fuel"
    defaultBaseValue: 100.0
    category: Resource
    min: 0.0
    max: "MaxFuel"

  - name: "MaxFuel"
    defaultBaseValue: 100.0
    category: Statistic
```

### 6.4 Cross-Set Dependencies

Attributes MAY reference Attributes from other registered sets:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "DerivedStatsSet"
dependencies:
  - "CombatAttributeSet"
attributes:
  - name: "MaxHealth"
    defaultBaseValue: 100.0
    category: Statistic
```

There is no expression language for derived Attributes. An Attribute that follows another is expressed with the existing pieces: an `Infinite` effect whose modifier is `AttributeBased` (§9.4.2). Such a magnitude is live, so the derived Attribute recalculates whenever its source changes.

``` yaml
# MaxHealth = 100 + 10 per point of Vitality (Vitality is declared in CombatAttributeSet)
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Derived_MaxHealth"
durationPolicy: Infinite
modifiers:
  - attribute: "MaxHealth"
    operation: Add
    magnitude:
      type: AttributeBased
      backingAttribute: "Vitality"
      source: Target
      coefficient: 10.0
```

The effect is applied once, at initialisation (a controller’s startup effects, §4.3). A derivation that is not linear in one Attribute — a product of two Attributes, a lookup — uses a `CustomCalculation` magnitude, whose calculator is an engine seam (§15.5).

Cross-set references are resolved at runtime. Implementations MUST:

1.  Validate all dependencies exist before registration

2.  Ensure proper recalculation order when dependencies change

3.  Prevent circular dependency chains

### 6.5 Schema Definition

``` yaml
AttributeSet:
  name: string                    # Required: Unique set identifier; holds no dot
  id: string                      # Another spelling of name; not both (§1.3)
  description: string             # Optional: short form of metadata.description; not both
  dependencies: [string]          # Optional: Required attribute sets
  attributes: [Attribute]         # Required: List of attributes, or a mapping by name
  metadata:                       # Optional: Additional configuration
    displayName: string
    description: string
```

The name of an Attribute Set and the name of an Attribute hold no dot (`.`). An Attribute is named by its name alone: Attribute names are one namespace over a content set, so no two sets declare the same one. A reference to an Attribute MAY also be written `SetName.AttributeName`. It names the Attribute `AttributeName` and claims that the set `SetName` declares it; it is the same Attribute as the bare name, so a runtime MUST read them alike. A reference check refuses one whose set is not defined or does not declare the Attribute, and one with more than one dot. This holds wherever a document names an Attribute: a modifier’s `attribute`, a `backingAttribute`, an Attribute’s `min` or `max` written as a name, an Attribute listed under a controller’s `attributeSets` (§4.6) and a key of a placement’s `attributeOverrides` (§18.2). Saves, snapshots and reports name an Attribute by its name alone.

`attributes` MAY be written as a mapping: each key is the name of an Attribute, and each value is that Attribute without `name` (§5.7). `Health: {default: 100}` is `- {name: Health, default: 100}`. A value is an object, not a number, and it does not write `name`. A key holds no dot, like the name it is. It is the same document as the list, so a runtime MUST read them alike. The order of the Attributes of a set carries no meaning.
