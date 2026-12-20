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

A GC holds an Attribute only as a member of a registered set. A controller configuration lists the sets it registers (§4.2), and nothing else gives it an Attribute. An Attribute is therefore authored inside the set that owns it: there is no schema for an Attribute as a document of its own, and the `Attributes` of the Attribute Set schema are the definition of §5.7.

### 6.3 Modular Design Patterns

#### Combat Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.27/schemas/attribute_set.json
Name: "CombatAttributeSet"
Attributes:
  - Name: "Health"
    DefaultBaseValue: 100.0
    Category: Resource
    Clamping:
      Min: 0.0
      Max: "MaxHealth"

  - Name: "MaxHealth"
    DefaultBaseValue: 100.0
    Category: Statistic
    Clamping:
      Min: 1.0

  - Name: "Mana"
    DefaultBaseValue: 50.0
    Category: Resource
    Clamping:
      Min: 0.0
      Max: "MaxMana"

  - Name: "MaxMana"
    DefaultBaseValue: 50.0
    Category: Statistic
    Clamping:
      Min: 0.0

  - Name: "AttackPower"
    DefaultBaseValue: 10.0
    Category: Statistic

  - Name: "Defense"
    DefaultBaseValue: 5.0
    Category: Statistic
```

#### Movement Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.27/schemas/attribute_set.json
Name: "MovementAttributeSet"
Attributes:
  - Name: "MoveSpeed"
    DefaultBaseValue: 600.0
    Category: Statistic
    Clamping:
      Min: 0.0

  - Name: "JumpVelocity"
    DefaultBaseValue: 800.0
    Category: Statistic

  - Name: "GravityScale"
    DefaultBaseValue: 1.0
    Category: Statistic

  - Name: "AirControl"
    DefaultBaseValue: 0.5
    Category: Statistic
    Clamping:
      Min: 0.0
      Max: 1.0
```

#### Vehicle Attribute Set

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.27/schemas/attribute_set.json
Name: "VehicleAttributeSet"
Attributes:
  - Name: "EngineTorque"
    DefaultBaseValue: 500.0
    Category: Statistic

  - Name: "MaxSpeed"
    DefaultBaseValue: 200.0
    Category: Statistic

  - Name: "TireGrip"
    DefaultBaseValue: 1.0
    Category: Statistic

  - Name: "Fuel"
    DefaultBaseValue: 100.0
    Category: Resource
    Clamping:
      Min: 0.0
      Max: "MaxFuel"

  - Name: "MaxFuel"
    DefaultBaseValue: 100.0
    Category: Statistic
```

### 6.4 Cross-Set Dependencies

Attributes MAY reference Attributes from other registered sets:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.27/schemas/attribute_set.json
Name: "DerivedStatsSet"
Dependencies:
  - "CombatAttributeSet"
Attributes:
  - Name: "MaxHealth"
    DefaultBaseValue: 100.0
    Category: Statistic
```

There is no expression language for derived Attributes. An Attribute that follows another is expressed with the existing pieces: an `Infinite` effect whose modifier is `AttributeBased` (§9.4.2). Such a magnitude is live, so the derived Attribute recalculates whenever its source changes.

``` yaml
# MaxHealth = 100 + 10 per point of Vitality (Vitality is declared in CombatAttributeSet)
$schema: https://ugas.jbltx.com/v1.0.0-draft.27/schemas/gameplay_effect.json
Name: "GE_Derived_MaxHealth"
DurationPolicy: Infinite
Modifiers:
  - Attribute: "MaxHealth"
    Operation: Add
    Magnitude:
      Type: AttributeBased
      BackingAttribute: "Vitality"
      Source: Target
      Coefficient: 10.0
```

The effect is applied once, at initialisation (a controller’s startup effects, §4.3). A derivation that is not linear in one Attribute — a product of two Attributes, a lookup — uses a `CustomCalculation` magnitude, whose calculator is an engine seam (§15.5).

Cross-set references are resolved at runtime. Implementations MUST:

1.  Validate all dependencies exist before registration

2.  Ensure proper recalculation order when dependencies change

3.  Prevent circular dependency chains

### 6.5 Schema Definition

``` yaml
AttributeSet:
  Name: string                    # Required: Unique set identifier
  Dependencies: [string]          # Optional: Required attribute sets
  Attributes: [Attribute]         # Required: List of attributes
  Metadata:                       # Optional: Additional configuration
    DisplayName: string
    Description: string
```
