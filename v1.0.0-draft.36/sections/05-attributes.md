## 5. Attributes

### 5.1 Attribute Data Structure

An Attribute MUST implement the following data structure:

``` typescript
struct Attribute {
  /** Permanent value, modified only by Instant effects and periodic executions */
  BaseValue: float;

  /** Dynamically calculated value including all active modifiers */
  CurrentValue: float;

  /** Collection of active modifiers affecting this attribute */
  Modifiers: ModifierStack;

  /** Static configuration for this attribute */
  Metadata: AttributeMetadata;
}

struct AttributeMetadata {
  /** Unique identifier for this attribute */
  Name: string;

  /** Attribute category */
  Category: AttributeCategory;

  /** Minimum allowed value (optional) */
  MinValue?: float | AttributeReference;

  /** Maximum allowed value (optional) */
  MaxValue?: float | AttributeReference;

  /** Replication configuration */
  ReplicationMode: AttributeReplicationMode;
}

enum AttributeCategory {
  /** Consumable values (Health, Mana, Stamina) */
  Resource,

  /** Derived statistics (Damage, Defense, Speed) */
  Statistic,

  /** Meta-attributes used for calculations only */
  Meta
}
```

### 5.2 Dual-Value Pattern

Every Attribute MUST implement the dual-value pattern consisting of Base Value and Current Value. This distinction is the primary mechanism for handling temporary modifications.

Base Value  
The permanent, persistent value of the Attribute. Base Values are modified ONLY by Instant effects and by the periodic executions of durational effects (§9.3), and represent permanent changes such as leveling, permanent upgrades, damage, or healing.

Current Value  
The dynamically calculated result of the Base Value plus all active temporary Modifiers. Current Values are ephemeral and automatically recalculated when Modifiers are added or removed.

| Component | Modification Source | Persistence |
|----|----|----|
| Base Value | Instant Effects and periodic executions (§9.3) | Persistent (saved) |
| Current Value | All Modifier types | Ephemeral (calculated) |

#### Instant Modifiers on the Base Value

An Instant effect applies each of its Modifiers **directly to the Base Value**, in authored order, according to the operation:

- `Add` / `AddPost` — add the (signed) magnitude to the Base Value.

- `Override` — set the Base Value to the magnitude.

- `Multiply` — multiply the Base Value by the magnitude, a factor as in the Current-Value pipeline (§5.3): a magnitude of `2` doubles the Base Value, `0.75` removes 25%. Channel grouping is a Current-Value concept and does not apply to a Base-Value write — each Instant `Multiply` scales the Base Value independently, in authored order.

One execution — an Instant application or one periodic execution (§9.3) — is one Base Value write, and a Base Value write is always three steps, in this order:

1.  **Re-clamp.** Clamp the stored Base Value of every Attribute the execution writes to its bounds as they resolve now (§5.4).

2.  **Operate.** Apply every operation of the execution, in order, with no clamp between two operations: the effect’s Modifiers in authored order, then the results of its Execution Calculations (§9.5).

3.  **Clamp.** Clamp each Attribute written to its bounds and store it.

Steps 1 and 3 clamp the Attributes in the order of their dependencies (§9.4.2): an Attribute is clamped after every Attribute written by the execution that it depends on, whether through a bound that references it (§5.4), through a live magnitude, or through a chain of these. Among Attributes that do not depend on one another, the order is that of their first write in step 2. So when `A` has `max: "B"`, `B` holds a live modifier backed by `C`, and one execution writes `A` then `C`, `C` is clamped before `A`. Step 1 matters when a bound has dropped since the Base Value was last written (§5.4). These per-operation rules are **total**: an implementation MUST NOT silently drop any operation (a `Multiply` on an Instant effect is a Base-Value scale, not a no-op). An Instant `Multiply` with magnitude `1` changes nothing, and one with magnitude `0` writes `0`.

Giving an Attribute the Base Value it starts with is **not** a write. That value — the Attribute’s `defaultBaseValue`, a Base Value set by a controller configuration (§4.2) or a scene placement (§18.2), or one restored from a snapshot (§14) — is stored as given, even when it lies outside the bounds. The Current Value reads clamped (§5.3), and the first write re-clamps (step 1). A `Health` that starts at `100` under a `MaxHealth` of `80` therefore reads `80`, and reads `100` once a startup effect raises `MaxHealth` by `20`: the result does not depend on whether bounds are examined before or after the startup effects are applied.

This applies only to **Instant** effects. A durational (Infinite / HasDuration) effect’s `Multiply` modifiers are Current-Value modifiers (§5.3) and are never written to the Base Value — including on the periodic ticks of a periodic durational effect, whose executions apply only `Add` / `AddPost` / `Override` to the Base Value (a periodic `Multiply`-to-base would double-count against the effect’s own Current-Value contribution and compound every tick). A percentage change that must be **permanent** is authored as an Instant `Multiply`; a percentage change that lasts **while an effect is active** is a durational `Multiply` in the Current-Value pipeline.

### 5.3 Modifier Pipeline

The Current Value calculation MUST follow a standardized pipeline to ensure mathematical consistency across implementations.

#### Formula

The Current Value $`V_{current}`$ is calculated as:

<div class="informalequation">

``` math
V_{current} = \max\left( V_{min},\ \min\left( V_{max},\ \left( V_{base} + \sum a_i \right) \times \prod_{c \in C} \left(1 + \sum_{k \in c} (f_k - 1)\right) + \sum b_l \right) \right)
```

</div>

Where: - $`V_{base}`$ = Base Value - $`a_i`$ = Pre-multiply flat additive modifiers (`Add` operations) - $`C`$ = the set of distinct Channel values among active `Multiply` modifiers; each modifier without a `channel` belongs to its own unique implicit singleton channel, whose factor is its magnitude - $`f_k`$ = magnitude of each `Multiply` modifier, a factor: `1.25` multiplies by 1.25 (+25%), `0.75` by 0.75 (a 25% penalty), `1` changes nothing. $`f_k - 1`$ is the modifier’s *bonus*: what it adds to, or takes from, a factor of 1 - $`b_l`$ = Post-multiply flat additive modifiers (`AddPost` operations; very rare) - $`V_{min}`$, $`V_{max}`$ = clamping constraints

Note that clamping is not mandatory; the simplified form is:

<div class="informalequation">

``` math
V_{current} = \left( V_{base} + \sum a_i \right) \times \prod_{c \in C} \left(1 + \sum_{k \in c} (f_k - 1)\right) + \sum b_l
```

</div>

#### Channel Aggregation

The channel product $`\prod_{c \in C}\!\left(1 + \sum_{k \in c} (f_k - 1)\right)`$ is how the "damage bucket" design is expressed at the pipeline level:

- *Same channel → bonuses ADD.* All `Multiply` modifiers sharing a `channel` value add their bonuses. The channel’s effective factor is `1 + sum of (magnitude − 1)`. Two modifiers of `1.20` in the same channel yield ×1.40, not ×1.44.

- *Different channels → factors MULTIPLY.* Each channel produces one effective factor; those factors are multiplied together. A ×1.40 channel and a ×1.30 channel yield ×1.82.

- *No channel → isolated singleton.* A `Multiply` modifier without a `channel` is in its own implicit channel, so its contribution is its magnitude — independent of all other modifiers. Two such modifiers of `1.20` yield ×1.44.

This is the primary tool for preventing linear power creep: bonuses from the same source category (e.g., "damage bonuses from gear") are additive within a channel, while bonuses from categorically different sources (e.g., "gear bonuses" vs. "legendary powers") are multiplicative across channels.

#### Order of Operations

The order of operations is CRITICAL for deterministic results:

1.  Sum all flat additive modifiers (`Add`): `flat = ΣAdd`

2.  Apply flat additions to Base Value: `value = Base + flat`

3.  Group `Multiply` modifiers by `channel`. For each channel, add the bonuses: `channel_factor = 1 + Σ(f_k − 1)`. A modifier without a `channel` is its own channel: `channel_factor = f_k`

4.  Multiply all channel factors together and apply: `value *= Π channel_factor`

5.  Add sum of all post-multiply flat additive modifiers (`AddPost`): `value += ΣAddPost`

6.  Apply `Override` modifiers (if any, replacing the result) — see conflict resolution below

7.  Apply clamping constraints

#### Override Conflict Resolution

When multiple active Override modifiers target the same Attribute simultaneously, implementations MUST resolve the conflict deterministically using the following ordered rules:

1.  *Priority wins*: The Override modifier from the `GameplayEffect` with the highest `priority` value replaces the result. Lower-priority Overrides are ignored for that Attribute.

2.  *Last-applied wins on tie*: If two or more competing Override modifiers share the same `priority`, the one from the most recently applied effect wins (LIFO order, determined by application timestamp). An instance that waited in a `RunInSequence` queue counts from when it started running (§9.6).

`priority` defaults to `0`. Effects intended to be overrideable by other effects should use lower priority values (e.g. `-10`); effects that must always dominate should use higher values (e.g. `100`).

> *Example:* A "Freeze" effect sets `MoveSpeed` Override to `0` at Priority `10`. A "Slow\` effect also sets an Override to `50` at Priority `5`. The Freeze wins because `10 > 5`. If a "Root" effect then sets an Override to `0` at Priority `10`, it ties with Freeze — the more recently applied effect’s Override is used, but the end result is identical.

#### Example Calculation

Given: - Base Value: 100 - `Add` Modifier 1: +20 - `Add` Modifier 2: +10 - `Multiply` Modifier 1: 1.10, `channel: "Gear"` - `Multiply` Modifier 2: 1.15, `channel: "Gear"` - `Multiply` Modifier 3: 1.50, `channel: "Legendary"` - `Multiply` Modifier 4: 2.00, no `channel` (implicit singleton) - No `AddPost`, no `Override`

Calculation:

    Step 1:   flat = 20 + 10 = 30
    Step 2:   value = 100 + 30 = 130
    Step 3:   channels → "Gear" = 1 + (1.10 − 1) + (1.15 − 1) = 1.25
                         "Legendary" = 1.50
                         <singleton> = 2.00
    Step 4:   value = 130 × 1.25 × 1.50 × 2.00 = 487.5
    Step 5:   value += 0  (no AddPost)
    Step 6:   no Override
    Step 7:   clamp to the attribute's bounds

Current Value = 487.5

Note that the two `Gear` modifiers **add** their bonuses into a single ×1.25 factor rather than compounding as `1.10 × 1.15`, while the separate channels multiply — this is the power-creep control described above. A modifier with no `channel` is its own singleton, not a member of a shared global channel.

### 5.4 Clamping and Bounds

Attributes MAY define minimum and maximum constraints. Constraints can be:

Static Values  
Fixed numeric bounds that do not change.

``` yaml
min: 0.0
max: 100.0
```

Dependent Attribute References  
Bounds referencing other Attributes, enabling dynamic constraints.

``` yaml
min: 0.0
max: "MaxHealth"  # References another attribute
```

When a constraint references another Attribute: 1. The referenced Attribute’s Current Value is used as the bound 2. Changes to the referenced Attribute trigger recalculation of dependent Attributes 3. Circular dependencies MUST NOT be created

Rule 1 means the **clamped** Current Value — §5.3 places clamping inside the definition of the Current Value (step 7 of the pipeline), so a bound resolves to the value a reader of the referenced Attribute would observe, not to its unclamped pipeline result. Resolving against the unclamped result would let a dependent Attribute exceed the very bound it references: if `MaxHealth` is itself capped at `200` and carries a `+500` buff, `Health` bounded by `max: "MaxHealth"` MUST be limited to `200`, not to `700`.

Because a Current Value includes the referenced Attribute’s active modifiers, a bound is **temporary** when they are. A bound that moves does not by itself rewrite a stored Base Value: the Base Value is only ever changed by a write (§5.2), while the Current Value is clamped to the bound as it resolves at each recalculation. Two consequences follow, and implementations MUST exhibit both:

- **A bound that drops and comes back costs nothing.** `Health` is `100` with `max: "MaxHealth"`, and a debuff lowers `MaxHealth` to `60`. The Current Value reads `60`; the Base Value is still `100`. When the debuff expires with no write in between, `Health` reads `100` again.

- **A write re-clamps first.** Every Base Value write starts by clamping the stored Base Value to the bounds as they resolve at that moment (§5.2 step 1). With a `+50` `MaxHealth` buff and a `+50` heal, `Health` has Base Value `150`. After the buff expires the Current Value reads `100`, and a `−30` hit gives `150 → 100 → 70`: the hit is visible, not absorbed by the stale excess. Likewise a write made while the bound is temporarily reduced is clamped to the reduced bound, and that result is permanent — the Base Value does not recover when the modifier expires. Implementations SHOULD surface this in tooling, as it is a common source of surprise.

> *Note:* When a resolved `min` exceeds a resolved `max`, `min` wins. This follows from the §5.3 formula $`max(V_{min}, min(V_{max}, x))`$, in which the `min` clamp is applied last. Dynamic bounds make the case reachable, so implementations MUST NOT reverse the order.

### 5.5 Attribute Metadata

Attribute Metadata defines static configuration:

*Category* - `Resource`: Consumable values that are spent and recovered (Health, Mana, Stamina) - `Statistic`: Derived values used in calculations (Damage, Defense, CritChance) - `Meta`: Internal values used only for calculations, not displayed to players

*Replication Flags* - `None`: Not replicated - `OwnerOnly`: Replicated only to owning client - `All`: Replicated to all clients

### 5.6 OnAttributeChanged Event

Any change to an Attribute—whether to Base Value or Current Value—MUST trigger an OnAttributeChanged event.

#### Event Payload

``` typescript
struct AttributeChangedEvent {
  /** The attribute that changed */
  Attribute: AttributeReference;

  /** Previous current value */
  OldValue: float;

  /** New current value */
  NewValue: float;

  /** The effect that caused the change (if any) */
  CausalEffect?: ActiveEffectHandle;

  /** Source of the change */
  Source?: GameplayController;

  /** Target of the change */
  Target: GameplayController;
}
```

#### Subscription Model

Observers SHOULD register for attribute change notifications:

``` typescript
interface IAttributeChangeObserver {
  OnAttributeChanged(event: AttributeChangedEvent): void;
}

// Registration
GC.RegisterAttributeChangeObserver(
  attribute: AttributeReference,
  observer: IAttributeChangeObserver
): void;

// Unregistration
GC.UnregisterAttributeChangeObserver(
  attribute: AttributeReference,
  observer: IAttributeChangeObserver
): void;
```

### 5.7 Schema Definition

An Attribute is written as an entry of an Attribute Set’s `attributes` (§6.2), in this shape. It is not a document of its own.

``` yaml
Attribute:
  name: string              # Required: Unique identifier; holds no dot
  defaultBaseValue: float   # Required: Initial base value (or default, base, initial)
  category: enum            # Optional: Resource | Statistic | Meta
  min: float | string       # Optional: Static value or attribute reference
  max: float | string       # Optional: Static value or attribute reference (§6.5)
  replicationMode: enum     # Optional: None | OwnerOnly | All
  metadata:                 # Optional: Additional configuration
    displayName: string     # Human-readable name
    description: string     # Tooltip description
    uiCategory: string      # UI grouping
```

`default`, `base` and `initial` are other spellings of `defaultBaseValue`. An Attribute writes exactly one of the four, and a runtime MUST read them alike.
