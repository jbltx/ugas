## 15. Implementation Examples

### 15.1 Basic Damage Application

#### Effect Definition

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.12/schemas/gameplay_effect.json
Name: "GE_BasicDamage"
DurationPolicy: Instant
Modifiers:
  - Attribute: "Health"
    Operation: Add
    Magnitude:
      Type: SetByCaller
      DataTag: "Damage.Amount"
GameplayCues:
  - "GameplayCue.Impact.Generic"
```

#### Application Flow

``` typescript
function ApplyDamage(target: GameplayController, damage: float): void {
  // 1. Create context
  const context = this.GC.MakeEffectContext();
  context.SetEffectCauser(this.Owner);

  // 2. Create spec
  const spec = this.GC.MakeOutgoingSpec(GE_BasicDamage, 1, context);

  // 3. Set damage amount
  spec.SetByCallerMagnitude("Damage.Amount", -damage);  // Negative for subtraction

  // 4. Apply to target
  const handle = this.GC.ApplyGameplayEffectToTarget(target, spec);

  // 5. Check success
  if (handle.IsValid()) {
    OnDamageApplied(target, damage);
  }
}
```

#### Attribute Change Handling

``` typescript
class HealthObserver implements IAttributeChangeObserver {
  OnAttributeChanged(event: AttributeChangedEvent): void {
    const oldValue = event.OldValue;
    const newValue = event.NewValue;

    // Update health bar UI
    this.HealthBar.SetPercent(newValue / this.MaxHealth);

    // Show damage number
    const damage = oldValue - newValue;
    if (damage > 0) {
      SpawnDamageNumber(damage, event.Target.GetLocation());
    }

    // Check for death
    if (newValue <= 0) {
      OnDeath(event.CausalEffect);
    }
  }
}
```

### 15.2 Buff/Debuff with Duration

#### Temporary Modifier

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.12/schemas/gameplay_effect.json
Name: "GE_StrengthBuff"
DurationPolicy: HasDuration
Duration:
  Type: ScalableFloat
  Value: 30.0
ExecutionPolicy: RunInMerge  # Refresh duration on reapplication
Modifiers:
  - Attribute: "AttackPower"
    Operation: Multiply
    Magnitude:
      Type: ScalableFloat
      Value: 0.25  # +25% damage
GrantedTags:
  - "Status.Buff.Strength"
GameplayCues:
  - "GameplayCue.Status.StrengthBuff"
```

#### Visual Cue Integration

``` typescript
class GC_Status_StrengthBuff extends GameplayCueLooping {
  private AuraEffect: ParticleSystem;
  private BuffIcon: UIWidget;

  OnAdd(context: CueContext): void {
    // Spawn visual aura
    this.AuraEffect = SpawnAttached(
      "PS_StrengthAura",
      context.Target,
      "Spine"
    );

    // Show buff icon in UI
    this.BuffIcon = ShowBuffIcon("Icon_Strength", context.Duration);

    // Play activation sound
    PlaySound("SFX_BuffActivate");
  }

  OnRemove(): void {
    this.AuraEffect.Destroy();
    this.BuffIcon.Remove();
    PlaySound("SFX_BuffExpire");
  }
}
```

### 15.3 Ability with Cast Time

``` yaml
Ability:
  Name: "GA_Fireball"

  Tags:
    AbilityTags:
      - "Ability.Type.Spell"
      - "Ability.Element.Fire"
    ActivationOwnedTags:
      - "State.Casting"
    ActivationBlockedTags:
      - "State.Silenced"

  Cost: "GE_Fireball_Cost"
  Cooldown: "GE_Fireball_Cooldown"
```

#### Task-Based Implementation

``` typescript
class GA_Fireball extends GameplayAbility {
  CastTime: float = 1.5;
  ProjectileClass: ProjectileClass;

  ActivateAbility(context: AbilityContext): void {
    // The runtime has already committed (§8.4): the cost is paid, the cooldown
    // is running and State.Casting is granted before ActivateAbility is called.
    // An ability never commits itself.

    // 1. Play cast animation
    PlayAnimation("Anim_CastFireball");

    // 2. Wait for cast time
    const waitTask = WaitDelay(this.CastTime);
    waitTask.OnComplete.Subscribe(this.OnCastComplete);

    // 3. Listen for interruption (a stun cancels the cast; the cost stays spent, §8.6)
    const interruptTask = WaitTagAdded("State.Stunned");
    interruptTask.OnTagFound.Subscribe(this.OnInterrupted);
  }

  OnCastComplete(): void {
    // Spawn and launch projectile
    const projectile = SpawnProjectile(
      this.ProjectileClass,
      this.GetAvatarLocation(),
      this.GetAimDirection()
    );
    projectile.SetDamageEffect(GE_FireballDamage);

    EndAbility(false);
  }

  OnInterrupted(): void {
    // Play fizzle effect
    TriggerCue("GameplayCue.Ability.Interrupted");
    EndAbility(true);
  }
}
```

### 15.4 Complex Calculation (Armor Penetration)

``` typescript
class ExecCalc_ArmorPenetration extends ExecutionCalculation {
  SourceCaptureDefinitions = [
    { Attribute: "AttackPower", CaptureTime: OnExecution },
    { Attribute: "ArmorPenetrationFlat", CaptureTime: OnExecution },
    { Attribute: "ArmorPenetrationPercent", CaptureTime: OnExecution },
    { Attribute: "CriticalChance", CaptureTime: OnExecution },
    { Attribute: "CriticalDamage", CaptureTime: OnExecution }
  ];

  TargetCaptureDefinitions = [
    { Attribute: "Armor", CaptureTime: OnExecution },
    { Attribute: "DamageReduction", CaptureTime: OnExecution }
  ];

  Execute(source, target, context): ModifierResult[] {
    // Get source stats
    const attackPower = source.Get("AttackPower");
    const armorPenFlat = source.Get("ArmorPenetrationFlat");
    const armorPenPercent = source.Get("ArmorPenetrationPercent");
    const critChance = source.Get("CriticalChance");
    const critDamage = source.Get("CriticalDamage");

    // Get target stats
    const targetArmor = target.Get("Armor");
    const damageReduction = target.Get("DamageReduction");

    // Calculate effective armor
    const armorAfterFlat = Math.max(0, targetArmor - armorPenFlat);
    const effectiveArmor = armorAfterFlat * (1 - armorPenPercent);

    // Armor damage reduction formula
    const armorDR = effectiveArmor / (effectiveArmor + 100);

    // Base damage
    let damage = attackPower * (1 - armorDR);

    // Apply critical hit.
    // Draw from the deterministic, seeded stream (context.RNG) rather than a
    // bare RandomFloat(), so a predicting client and the server roll the same
    // crit and avoid a rollback. The stream is seeded from PredictionKey.Seed
    // (§13.8.1) and positioned at the activation Sub's shared cursor (§9.5.1); see the
    // "Randomness in Execution Calculations" rule in §9.5. (This calculation
    // stays Predictable; a roll that must be server-only would instead set
    // Predictable = false: check before speculative commit, or unwind and
    // await the SAME authoritative request if discovered later (§13.4).)
    if (context.RNG.NextFloat() < critChance) {
      damage *= critDamage;
      context.SetTag("Hit.Critical");
    }

    // Apply flat damage reduction
    damage *= (1 - damageReduction);

    return [{
      Attribute: "Health",
      Operation: Add,
      Magnitude: -damage
    }];
  }
}
```

### 15.5 Engine Seams

UGAS data is portable, but a game is not made of data alone. An *engine seam* is a point where this specification deliberately stops and names what the engine or title must supply. Seams are part of the contract: a data set that depends on one is complete only together with its implementation, and the dependency must be visible rather than implied.

| Seam | What the engine or title supplies | Referenced from data as |
|----|----|----|
| Attribute thresholds | Detecting that an Attribute crossed a value and reacting: death at `Health` 0, exhaustion at `Stamina` 0, a level-up at an XP total. The reaction is expressed through the pillars (apply an Effect, cancel abilities, tear down the GC, send a gameplay event). | Not referenced; listed by the pack |
| Execution calculations | The `Execute` body of each calculation (§9.5). | `Executions[].CalculatorClass` (`ExecCalc_*`) |
| Magnitude calculators | The body of each custom magnitude calculation (§9.4.2). | `Magnitude.CalculatorClass` (`MMC_*`) |
| Curve tables | The `(x, y)` keys of each named curve (§9.4.2). | `Magnitude.Curve` |
| Input-modifier calculators | The body of a `Custom` input modifier (§11). | `CalculatorClass` on the modifier |
| Presentation tasks | Montages, projectiles, targeting reticles and confirmation UI (§10.7). | `Tasks[].Type` |
| Extension tasks | The implementation of any task type outside §10.8. | `Tasks[].Type` |
| Gameplay events | Sending the transient events that `WaitGameplayEvent` waits for (a landing, an animation notify, a match-state change). | `Params.EventTag` |
| Spatial queries and affiliation | The spatial index and the team model that answer §17.2. | `Area`, `MaxRange`, `Affiliation`, regions |
| Physics-owned state | Effects the engine applies and removes from simulation state it alone knows — grounded, in water, colliding. | Not referenced; listed by the pack |

There is intentionally no declarative trigger of the form "when Attribute X reaches V, do Y" in this version. Threshold reactions are a seam, so that a runtime never has to guess one from an attribute’s name.

#### Listing seams (normative)

A distributed data set — a genre pack, a sample, a title’s exported definitions — MUST list the engine seams it depends on, in an "Engine seams" section of its documentation. Each entry names the seam, the identifier the data uses for it (a calculator class, a task type, an event tag, a curve name) where there is one, and what a runtime must do for the data to play as intended. A data set that uses none says so. A reader must be able to tell from that list alone what has to be written in engine code before the data set is playable.
