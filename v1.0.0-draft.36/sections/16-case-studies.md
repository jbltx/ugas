## 16. Case Studies

### 16.1 Platformer (Mario-style)

#### Movement Attributes

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "PlatformerMovementSet"
attributes:
  - name: "GravityScale"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "JumpVelocity"
    defaultBaseValue: 1200.0
    category: Statistic

  - name: "AirControl"
    defaultBaseValue: 0.65
    category: Statistic
    min: 0.0
    max: 1.0

  - name: "CoyoteTimeDuration"
    defaultBaseValue: 0.15
    category: Statistic

  - name: "JumpBufferDuration"
    defaultBaseValue: 0.1
    category: Statistic

  - name: "VerticalVelocity"
    defaultBaseValue: 0.0
    category: Meta

  - name: "HorizontalSpeed"
    defaultBaseValue: 600.0
    category: Statistic
```

#### Jump Ability with Variable Height

``` typescript
class GA_Jump extends GameplayAbility {
  // Handle to the Infinite Effect that grants State.InAir while airborne.
  // State.Grounded is managed by the physics subsystem via its own Effect,
  // not by this ability — tag ownership follows responsibility.
  private inAirHandle: ActiveEffectHandle;

  ActivateAbility(context: AbilityContext): void {
    // Check grounded OR coyote time
    if (!this.Owner.Tags.MatchesTag("State.Grounded") &&
        !this.Owner.Tags.MatchesTag("Status.CoyoteTime")) {
      EndAbility(true);
      return;
    }

    // Grant State.InAir via an Effect — direct tag mutation is prohibited (§3.1).
    // GE_InAir is an Infinite Effect with grantedTags: ["State.InAir"].
    // The physics subsystem independently removes its GE_Grounded effect
    // when it detects the character is no longer on the ground.
    const inAirSpec = MakeOutgoingSpec(GE_InAir, 1);
    this.inAirHandle = ApplyGameplayEffectToSelf(inAirSpec);

    const jumpVelocity = this.Owner.GetAttribute("JumpVelocity");
    ApplyImpulse(Vector3.Up * jumpVelocity);

    // Variable height: wait for button release
    const releaseTask = WaitInputRelease("Jump");
    releaseTask.OnReleased.Subscribe(this.OnJumpReleased);

    // Wait for landing
    const landTask = WaitGameplayEvent("Event.Landed");
    landTask.OnEvent.Subscribe(this.OnLanded);
  }

  OnJumpReleased(heldDuration: float): void {
    // Short press = cut jump short.
    // VerticalVelocity is a GAS Attribute kept in sync by the physics Avatar,
    // so this remains a pure GAS query — no direct physics coupling here.
    if (this.Owner.GetAttribute("VerticalVelocity") > 0) {
      // Apply gravity multiplier for shorter jump
      const cutSpec = MakeOutgoingSpec(GE_JumpCut, 1);
      ApplyGameplayEffectToSelf(cutSpec);
    }
  }

  OnLanded(): void {
    // Remove State.InAir by removing the Effect that granted it.
    // The physics subsystem re-applies its GE_Grounded effect on landing.
    RemoveActiveGameplayEffect(this.inAirHandle);
    EndAbility(false);
  }
}
```

The class above is a code-defined ability. The same jump can be authored as data with the core task vocabulary (§10.8), provided it waits on *state* rather than on a one-shot landing event: own `State.InAir` through `activationOwnedTags`, then `WaitAny[WaitTagRemoved{State.Grounded}, WaitDelay]` (lift-off), `WaitAny[WaitInputRelease{Jump}, WaitTagAdded{State.Grounded}]`, `ApplyEffectToOwner{GE_JumpCut}`, `WaitTagAdded{State.Grounded}`, `RemoveEffectFromOwner{GE_JumpCut}`. A sequence that waited for an `Event.Landed` after the release would hang whenever the landing came first. The `action` genre pack ships this form; the impulse and the grounded effect remain engine seams (§15.5).

#### Power-Up Effects

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_SuperMushroom"
durationPolicy: Infinite
grantedTags:
  - "State.PowerUp.Super"
modifiers:
  - attribute: "Scale"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 2.0  # doubles size
gameplayCues:
  - "GameplayCue.PowerUp.Super"
---
# The extra hit point is a separate Instant effect. As a modifier on the Infinite
# effect above it would be a permanent +1 on the Current Value, and Health could
# never be reduced below 1 while the power-up lasted.
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_SuperMushroom_Heal"
durationPolicy: Instant
modifiers:
  - attribute: "Health"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: 1.0  # Gain 1 hit point
```

### 16.2 Racing (Forza-style)

#### Vehicle Attribute Sets

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "VehiclePerformanceSet"
attributes:
  - name: "EngineTorque"
    defaultBaseValue: 400.0
    metadata:
      description: "Base torque in Nm"

  - name: "EngineRPM"
    defaultBaseValue: 0.0
    category: Meta

  - name: "MaxSpeed"
    defaultBaseValue: 250.0
    metadata:
      description: "Top speed in km/h"

  - name: "TireGripMultiplier"
    defaultBaseValue: 1.0
    category: Statistic

  - name: "AeroDownforce"
    defaultBaseValue: 100.0
    metadata:
      description: "Downforce coefficient"

  - name: "TireTemperature"
    defaultBaseValue: 80.0
    min: 20.0
    max: 150.0
```

#### Biome-Based Area Effects

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Biome_Mud"
durationPolicy: Infinite
applicationRequiredTags:
  - "Vehicle"
modifiers:
  - attribute: "TireGripMultiplier"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 0.4  # 40% of normal grip (-60%)
  - attribute: "MaxSpeed"
    operation: Add
    magnitude:
      type: ScalableFloat
      value: -30.0  # Reduce top speed
grantedTags:
  - "Surface.Mud"
---
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Biome_Asphalt"
durationPolicy: Infinite
applicationRequiredTags:
  - "Vehicle"
# No modifier: asphalt is the baseline grip. An Override to 1.0 here would replace
# the whole computed value (§5.3 step 6) and erase every tuning upgrade.
grantedTags:
  - "Surface.Asphalt"
```

Each biome is a region of the track (§17.4) that lists its effect under `appliedEffects`: the effect is applied when the vehicle’s anchor enters the region and removed when it leaves.

#### Physics Integration

``` typescript
class ExecCalc_VehicleTraction extends ExecutionCalculation {
  SourceCaptureDefinitions = [
    { Attribute: "TireGripMultiplier", CaptureTime: OnExecution },
    { Attribute: "AeroDownforce", CaptureTime: OnExecution },
    { Attribute: "TireTemperature", CaptureTime: OnExecution },
    { Attribute: "CurrentSpeed", CaptureTime: OnExecution }
  ];

  Execute(source, target, context): ModifierResult[] {
    const baseGrip = source.Get("TireGripMultiplier");
    const downforce = source.Get("AeroDownforce");
    const tireTemp = source.Get("TireTemperature");
    const speed = source.Get("CurrentSpeed");

    // Downforce increases with speed squared
    const downforceBonus = (downforce * speed * speed) / 100000;

    // Tire temperature optimal range: 80-100
    let tempMultiplier = 1.0;
    if (tireTemp < 80) {
      tempMultiplier = 0.7 + (tireTemp / 80) * 0.3;
    } else if (tireTemp > 100) {
      tempMultiplier = 1.0 - ((tireTemp - 100) / 50) * 0.3;
    }

    const effectiveTraction = baseGrip * (1 + downforceBonus) * tempMultiplier;

    return [{
      Attribute: "AvailableTraction",
      Operation: Override,
      Magnitude: effectiveTraction
    }];
  }
}
```

### 16.3 ARPG (Diablo-style)

#### Damage Bucket Architecture

The "Damage Bucket" system prevents linear power creep by organizing `Multiply` modifiers into named channels. Modifiers in the same channel add their bonuses; channels multiply against each other. Because the `channel` mechanism is built into the modifier pipeline (§5.3), the bucket design is expressed *declaratively* in Effect YAML — no custom calculation code required for the stacking logic itself.

Three canonical buckets:

| Channel | What goes in it | Stacking |
|----|----|----|
| `"MainStat"` | Stat-derived scaling (e.g. Strength → +damage) | Additive |
| `"DamageBonuses"` | Conditional damage bonuses (fire, vs. elites, while healthy …) | Additive |
| `"LegendaryPowers"` | Item set / legendary power multipliers | Additive within, ×MainStat ×DamageBonuses across |

``` yaml
# GE_Weapon_FireSword.yaml — item that grants a fire damage bonus
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/gameplay_effect.json
name: "GE_Weapon_FireSword"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.20        # +20% fire damage
    channel: "DamageBonuses"
```

``` yaml
# GE_Set_LegendaryPower.yaml — set bonus: +50% damage (its own channel)
name: "GE_Set_LegendaryPower"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.50        # +50% legendary multiplier
    channel: "LegendaryPowers"
```

``` yaml
# GE_MainStat_Strength.yaml — applied by the attribute system per point of Strength
name: "GE_MainStat_Strength"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: AttributeBased
      backingAttribute: "Strength"
      source: Source
      coefficient: 0.01  # +1% per Strength point
      postMultiplyAdditive: 1.0  # the result is the factor: 1 + 1% per point
    channel: "MainStat"
```

``` yaml
# GE_Gem_Ruby.yaml — socketed gem: a second bonus in the same bucket as the sword
name: "GE_Gem_Ruby"
durationPolicy: Infinite
modifiers:
  - attribute: "WeaponDamage"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 1.15        # +15% damage
    channel: "DamageBonuses"
```

With all four effects active (Strength 50, fire sword, ruby, legendary set): - `MainStat` channel factor: `1 + (0.01 × 50)` = *×1.50* - `DamageBonuses` channel factor: `1 + 0.20 + 0.15` = *×1.35* - `LegendaryPowers` channel factor: `1 + 0.50` = *×1.50* - Final `WeaponDamage` multiplier: `1.50 × 1.35 × 1.50` = *×3.04*

vs. the same four with no channel: `1.50 × 1.20 × 1.15 × 1.50` = *×3.11* — a modest difference at low item counts that compounds severely at higher counts.

*Conditional modifiers* that depend on the **target’s** state at hit-time — the Vulnerability bonus, or a passive such as "Elite Hunter: +15% damage vs. elites" — cannot be authored as a modifier on the attacker’s `WeaponDamage`: `applicationRequiredTags` is tested once, against the GC the effect is applied to, when it is applied (§9.1), so it cannot make an attacker-side bonus follow whichever enemy is being hit. They belong in an `ExecutionCalculation`, but only for the conditional logic — the stacking math is already handled by the pipeline:

``` typescript
class ExecCalc_ARPGDamage extends ExecutionCalculation {
  Execute(source, target, context): ModifierResult[] {
    // All bucket stacking is already resolved in WeaponDamage's Current Value.
    const weaponDamage = source.Get("WeaponDamage");

    // Only conditional logic needs to live here. Both bonuses are conditions on
    // the target, so they share one additive "vs. target" bucket.
    const vulnerabilityBonus = target.Tags.MatchesTag("Status.Vulnerable") ? 0.20 : 0.0;
    // Elite Hunter: the attacker owns the passive's tag; the target is an elite.
    const eliteHunterBonus =
      source.Tags.MatchesTag("Passive.EliteHunter") && target.Tags.MatchesTag("Enemy.Elite") ? 0.15 : 0.0;

    return [{
      Attribute: "Health",
      Operation: Add,
      Magnitude: -weaponDamage * (1 + vulnerabilityBonus + eliteHunterBonus)
    }];
  }
}
```

#### Combat Tag Queries

``` typescript
class GA_Whirlwind extends GameplayAbility {
  ActivateAbility(context: AbilityContext): void {
    // This ability tags
    this.AbilityTags = ["Ability.Type.Melee", "DamageType.Physical"];

    // Find targets in radius
    const targets = GetActorsInRadius(this.Owner.Location, 500);

    for (const target of targets) {
      // Check immunities
      if (target.Tags.MatchesTag("Immunity.Physical")) {
        // Show immune text
        SpawnFloatingText(target, "IMMUNE");
        continue;
      }

      // Apply damage effect
      const spec = MakeOutgoingSpec(GE_WhirlwindDamage, this.Level);

      // Check for vulnerability bonus
      if (target.Tags.MatchesTag("Status.Vulnerable")) {
        spec.SetByCallerMagnitude("VulnerabilityBonus", 0.2);
      }

      ApplyGameplayEffectToTarget(target.GC, spec);
    }
  }
}
```

#### Procedural Item Effects

``` typescript
class ItemEquipSystem {
  EquipItem(item: Item): void {
    // Create infinite effect for item stats
    const itemEffect = GenerateItemEffect(item);

    // Apply effect
    const handle = this.GC.ApplyGameplayEffectToSelf(itemEffect);

    // Store handle for unequip
    this.EquippedItemEffects.set(item.ID, handle);

    // Grant item abilities
    for (const ability of item.GrantedAbilities) {
      this.GC.GrantAbility(ability.Class, ability.Level, ability.InputID);
    }
  }

  GenerateItemEffect(item: Item): EffectSpec {
    const effect = new GameplayEffect();
    effect.durationPolicy = Infinite;

    // Add modifiers for each stat roll
    for (const stat of item.Stats) {
      effect.modifiers.push({
        attribute: stat.AttributeName,
        operation: stat.Operation,
        magnitude: { type: ScalableFloat, value: stat.Value }
      });
    }

    // Add item tag
    effect.grantedTags.push(`Item.Equipped.${item.Slot}`);
    effect.grantedTags.push(`Item.Type.${item.Type}`);

    return MakeOutgoingSpec(effect, 1, MakeEffectContext());
  }
}
```

### 16.4 Puzzle (2048-style)

#### Grid Cell Attributes

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.36/schemas/attribute_set.json
name: "PuzzleCellSet"
attributes:
  - name: "CellValue"
    defaultBaseValue: 0.0
    category: Statistic

  - name: "GridX"
    defaultBaseValue: 0.0
    category: Meta

  - name: "GridY"
    defaultBaseValue: 0.0
    category: Meta

  - name: "MergePriority"
    defaultBaseValue: 0.0
    category: Meta
```

#### Move Ability with Tasks

``` typescript
class GA_GridMove extends GameplayAbility {
  Direction: Vector2;

  ActivateAbility(context: AbilityContext): void {
    // Task 1: Scan grid
    const cells = ScanOccupiedCells();

    // Sort by direction (front to back)
    cells.sort((a, b) => GetDirectionPriority(a, b, this.Direction));

    // Calculate movements
    const movements: CellMovement[] = [];
    const merges: CellMerge[] = [];

    for (const cell of cells) {
      const result = CalculateDestination(cell, this.Direction);
      if (result.CanMove) {
        movements.push(result);
        if (result.WillMerge) {
          merges.push(result.MergeInfo);
        }
      }
    }

    // Apply movement effects
    for (const move of movements) {
      const moveSpec = MakeOutgoingSpec(GE_CellMove, 1);
      moveSpec.SetByCallerMagnitude("NewX", move.DestX);
      moveSpec.SetByCallerMagnitude("NewY", move.DestY);
      ApplyGameplayEffectToTarget(move.Cell.GC, moveSpec);
    }

    // Apply merge effects
    for (const merge of merges) {
      const mergeSpec = MakeOutgoingSpec(GE_CellMerge, 1);
      ApplyGameplayEffectToTarget(merge.TargetCell.GC, mergeSpec);

      // Mark source for destruction via an Effect — direct tag mutation is prohibited (§3.1).
      // GE_PendingDestroy is an Infinite Effect with grantedTags: ["Status.PendingDestroy"].
      const destroySpec = MakeOutgoingSpec(GE_PendingDestroy, 1);
      ApplyGameplayEffectToTarget(merge.SourceCell.GC, destroySpec);
    }

    // Wait for animations
    const animTask = WaitDelay(0.2);
    animTask.OnComplete.Subscribe(this.OnMoveComplete);
  }

  OnMoveComplete(): void {
    // Destroy merged sources
    DestroyTaggedCells("Status.PendingDestroy");

    // Spawn new tile
    SpawnRandomTile();

    // Check win/lose conditions
    CheckGameState();

    EndAbility(false);
  }
}
```

#### Undo via Effect Audit Trail

Rather than snapshotting raw cell values, the undo system hooks into the GC Effect application pipeline via `OnBeforeEffectApplied`. Each effect applied during a turn is recorded alongside the pre-apply attribute values it will overwrite. Undoing a turn replays those pre-apply values back through Instant Effects — the undo state is derived entirely from the Effect layer, not from bespoke value captures.

``` typescript
interface EffectRecord {
  TargetGC: GameplayController;
  Spec: EffectSpec;
  /** Attribute values captured immediately before this Effect was applied. */
  PreApplyValues: Map<string, number>;
}

interface TurnRecord {
  EffectsApplied: EffectRecord[];
}

class UndoSystem {
  private TurnHistory: TurnRecord[] = [];
  private CurrentTurn: TurnRecord | null = null;

  /** Called by GA_Move at the start of each player turn. */
  BeginTurn(): void {
    this.CurrentTurn = { EffectsApplied: [] };
  }

  /**
   * Hook registered on each cell GC as OnBeforeEffectApplied.
   * The GC pipeline calls this immediately before applying an Effect,
   * giving us a chance to snapshot the attribute values that will change.
   */
  OnBeforeEffectApplied(targetGC: GameplayController, spec: EffectSpec): void {
    if (!this.CurrentTurn) return;
    const preApplyValues = new Map<string, number>();
    for (const modifier of spec.EffectClass.modifiers) {
      preApplyValues.set(modifier.attribute, targetGC.GetAttribute(modifier.attribute));
    }
    this.CurrentTurn.EffectsApplied.push({ TargetGC: targetGC, Spec: spec, PreApplyValues: preApplyValues });
  }

  /** Called by GA_Move after all effects for the turn have been applied. */
  CommitTurn(): void {
    if (this.CurrentTurn) {
      this.TurnHistory.push(this.CurrentTurn);
      this.CurrentTurn = null;
    }
  }

  Undo(): void {
    if (this.TurnHistory.length === 0) return;
    const lastTurn = this.TurnHistory.pop()!;

    // Restore pre-apply values in reverse Effect order.
    // Each restore is itself an Instant Override Effect — undo flows through
    // the same pipeline as every other state change.
    for (const record of [...lastTurn.EffectsApplied].reverse()) {
      const restoreSpec = MakeOutgoingSpec(GE_RestoreValues, 1);
      for (const [attr, value] of record.PreApplyValues) {
        restoreSpec.SetByCallerMagnitude(attr, value);
      }
      ApplyGameplayEffectToTarget(record.TargetGC, restoreSpec);
    }
  }
}
```

`GE_RestoreValues` is an Instant Effect with one `Override` modifier per restored attribute, driven by `SetByCaller` magnitudes. Every undo operation passes through the standard Effect pipeline: it is observable, replicable, and appears in the Effect audit trail exactly like any other state change.
