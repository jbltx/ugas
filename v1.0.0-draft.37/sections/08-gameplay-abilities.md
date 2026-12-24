## 8. Gameplay Abilities

### 8.1 Ability Definition

A Gameplay Ability is a self-contained unit of logic defining an action an Actor can perform. Unlike simple function calls, Abilities are asynchronous, stateful objects with defined lifecycles.

#### Ability Class Structure

``` typescript
abstract class GameplayAbility {
  /** Tags describing this ability */
  abilityTags: TagContainer;

  /**
   * While this ability is active, no ability on the same GC whose abilityTags
   * match any of these tags can activate (§8.3 check 5).
   */
  blockAbilitiesWithTags: TagContainer;

  /**
   * On Commit, every other active ability on the same GC whose abilityTags
   * match any of these tags is cancelled (§8.4, §8.6).
   */
  cancelAbilitiesWithTags: TagContainer;

  /** Tags the owner must ALL have for activation */
  activationRequiredTags: TagContainer;

  /** Tags that prevent activation if the owner has ANY of them */
  activationBlockedTags: TagContainer;

  /**
   * Tags applied to the owner while this ability is active.
   * Implementations MUST apply these as an auto-generated Infinite GameplayEffect
   * on CommitAbility and remove that effect on EndAbility/CancelAbility.
   * Direct tag mutation is prohibited (see §3.1).
   */
  activationOwnedTags: TagContainer;

  /** Cost effect applied on commit */
  CostEffect?: GameplayEffectClass;

  /** Cooldown effect applied on commit */
  CooldownEffect?: GameplayEffectClass;

  /** Single (default): one attempt at a time per grant. Multiple: concurrent attempts (§8.3). */
  instancing: "Single" | "Multiple";

  /** Data-authored task sequence run after Commit (§10.7). Empty: the ability ends right after Commit. */
  tasks: TaskDefinition[];

  /** Called when ability is activated */
  abstract ActivateAbility(context: AbilityContext): void;

  /** Called when ability ends */
  abstract EndAbility(wasCancelled: boolean): void;
}
```

#### AbilitySpec (Instance Data)

``` typescript
struct AbilitySpec {
  /** Reference to the ability class */
  AbilityClass: GameplayAbilityClass;

  /** Current level of this ability instance */
  Level: number;

  /** Input action binding (if any) */
  InputID?: InputID;

  /**
   * The grant's handle: a positive integer, never used again along the timeline the GC
   * is on (§14.4). 0 is the invalid handle. See "Grant handles and grant order" below.
   */
  Handle: AbilitySpecHandle;

  /** Handle of the effect instance that holds this grant (§9.8). Absent: no instance holds it. */
  SourceEffect?: ActiveEffectHandle;

  /** Runtime parameters */
  Parameters: Map<string, any>;

  /** Runtime attempt identity is separate from the reusable grant Handle. */
  AttemptId?: uint64;
  State: AbilityState;
  ValidationDeadline?: number; // server monotonic milliseconds
  TerminalOutcome?: "Accepted" | "Rejected" | "Cancelled";

  /** Is currently active? PendingConfirmation is false. */
  IsActive: boolean;

  /** Index into AbilityClass.tasks of the task currently waiting (§10.7); undefined when not active. */
  TaskCursor?: number;

  /**
   * Reference to the auto-generated Infinite Effect that grants activationOwnedTags.
   * A generated effect has no handle (§9.9): GeneratedEffectRef is internal to the runtime,
   * never an ActiveEffectHandle, never saved, never sent.
   * Set by CommitAbility; cleared by EndAbility/CancelAbility.
   * Undefined when the ability is not active.
   */
  ActiveOwnedTagsEffect?: GeneratedEffectRef;
}
```

#### Grant handles and grant order

Every grant the GC makes takes a handle above every grant handle the GC issued before, whatever made the grant: the controller configuration (§4.3 step 4, in listed order), a call to `GrantAbility` (§4.5) or an effect instance (§9.8, in declaration order within one instance). A handle is never used again along the timeline the GC is on, not even after the grant is removed; what a restore does to that timeline is in §14.4. A grant the runtime refuses (§4.3) is not made and takes no handle. The numbers themselves are the runtime’s: only their order and which grants take one are fixed, as for effect handles (§9.9).

*Grant order* is the order in which the GC’s grants were made, which is the ascending order of their handles. It is the order in which `GetGrantedAbilities` lists them (§4.5), a trigger of an Input Action attempts them (§11.9) and an activation by ability name tries them (§8.3).

### 8.2 Lifecycle State Machine

The base lifecycle assumes the `Activating (Validating)` checks of §8.3 are synchronous: an ability that passes them proceeds straight to Commit (§8.4). Some activations, however, require **asynchronous** server-side validation (anti-cheat, remote inventory, entitlement/auth) whose result is not known synchronously. The `PendingConfirmation` state models that unresolved authoritative outcome; its full normative treatment, including the client-side prediction path, is in §8.8.

`PendingConfirmation` sits between `Activating (Validating)` and `Commit`. Synchronous-only abilities skip it and go `Validating → Commit` exactly as before; abilities that require asynchronous validation (§8.8) route through it. Under client-side prediction (§13.8) the predicting client may instead **speculatively** enter Active while the authoritative side holds the activation in `PendingConfirmation` until the server confirms or rejects the prediction key — the reject edge rolls the speculative activation back to `Granted` via §13.5.

``` mermaid
flowchart TB
    accTitle: Gameplay Ability lifecycle
    accDescr: Granting enables activation. Synchronous checks may fail or route to asynchronous confirmation or commit. Failed validation or commit returns to Granted. Successful commit enters Active; ending or cancellation returns through Ending to Granted.
    NotGranted -->|Grant| Granted
    Granted -->|TryActivate| Validating["Validating<br/>Synchronous checks"]
    Validating -->|Fail| Granted
    Validating -->|Pass| AsyncRequired{"Async required?"}
    AsyncRequired -->|Yes| PendingConfirmation
    AsyncRequired -->|No| Commit[Recheck + Commit]
    PendingConfirmation -->|Fail / cancel| Granted
    PendingConfirmation -->|Success| Commit
    Commit -->|Fail| Granted
    Commit -->|Success| Active
    Active -->|End / Cancel| Ending
    Ending --> Granted
```

- Predicting client: capture first, then speculative Commit/Active.

- Server: remain PendingConfirmation until validation and recheck succeed.

- Success AND failure: reconcile authoritative state and replay eligible later inputs (§13.5).

- Cancelled/ended local presentation is never resurrected by a late response.

### 8.3 Activation Requirements

Before an Ability can activate, the following checks MUST pass, in this order:

1.  *Granted Check*: The ability must be granted to the GC.

2.  *No Conflicting Activation*: With `instancing: Single` (the default) the grant must be neither active nor pending validation. With `instancing: Multiple` each activation is a separate attempt with its own attempt state, task cursor and owned-tags effect, and this check always passes.

3.  *Required Tags*: The owner must have all tags in `activationRequiredTags`.

4.  *Blocked Tags*: The owner must NOT have any tag in `activationBlockedTags`.

5.  *Not Blocked by an Active Ability*: No other grant currently active on the same GC lists, in its `blockAbilitiesWithTags`, a tag that matches one of this ability’s `abilityTags`.

6.  *Cooldown Verification*: The ability must not be on cooldown.

7.  *Cost Verification*: The cost must be affordable.

8.  *Range*: When the ability declares `maxRange` and the activation names a target, the target must be within range (§17.3).

9.  *Target*: When the ability declares `target` and the activation names a target, that target must match the affiliation relative to the owner (§17.2).

Tag tests in checks 3–6 use the hierarchical `MatchesTag` semantics of §7.3. "Matches" in check 5 (and in `cancelAbilitiesWithTags`, §8.4) is between an ability’s own `abilityTags` and the listed tags: an ability tagged `Ability.Type.Spell.Fire` is matched by a listed `Ability.Type.Spell`.

`blockAbilitiesWithTags` and `cancelAbilitiesWithTags` act on *other* grants. A grant never blocks or cancels its own attempts, even when its own `abilityTags` match: whether a grant may run several attempts at once is decided by `instancing` alone (check 2). Two grants of the same ability on one GC are two grants, and do block or cancel each other.

The Target check (check 9) is made like the Range check. When the activation names no target there is no check. With `SelfOnly`, a named target other than the owner fails. A named target that no longer exists (§10.8 rule 1) matches no affiliation, not even `Any`, so the check fails; with a `maxRange` the Range check has already failed first. A named target on another clock is treated by this check as the Range check treats it: an activation that names it fails and changes nothing (§9.3 rule 4). The check reads affiliation only, never tags: the tag filters of a task act when the task selects its target (§10.8). A failure of check 9 is a Target failure, distinct from a Range failure. Everything after the checks is unchanged.

An activation names one grant, by its handle (`TryActivateAbility`, §4.5), or an ability, by its name (`TryActivateAbilityByName`). An activation by name attempts the GC’s grants of that ability in grant order (§8.1) and stops at the first one that activates; it succeeds when one did. Each attempt that fails reports its own failure, as any attempt does. When the GC holds no grant of the ability, the activation fails the Granted check (check 1) once. It differs from a trigger of an Input Action (§11.9), which attempts every grant bound to the Action, because a call by name asks for one activation.

The four tag fields that gate or interrupt abilities are distinct and MUST NOT be conflated:

| Field | Tested against | Meaning |
|----|----|----|
| `activationRequiredTags` | Owner’s tags | Activation fails unless the owner has all of them. |
| `activationBlockedTags` | Owner’s tags | Activation fails if the owner has any of them. |
| `blockAbilitiesWithTags` | Other abilities' `abilityTags` | While this ability is active, matching abilities cannot activate. |
| `cancelAbilitiesWithTags` | Other abilities' `abilityTags` | When this ability commits, matching active abilities are cancelled. |

None of them is re-evaluated against the owner while the ability runs: an ability is not cancelled because a tag in its own `activationBlockedTags` appears mid-execution. Interrupting a running ability from a tag change is done by a task that waits on that tag (§10.8) or by title logic calling `CancelAbility`.

#### Cooldown check

An ability is *on cooldown* when it declares a `cooldown` effect and the owner matches **any** tag in that effect’s `grantedTags`. There is no separate cooldown timer: the cooldown lasts exactly as long as an active effect grants one of those tags. A Cooldown effect MUST be durational and MUST grant at least one tag under the reserved `Cooldown.*` prefix (§7.1). Two abilities whose Cooldown effects grant the same tag share a cooldown.

An ability whose `Cooldown` effect breaks that rule, or whose `Cost` effect is not `Instant`, is an authoring error. A runtime MUST refuse to grant it and report the reason, as it does for an unknown task type (§10.7); it MUST NOT grant it and fail at the first Commit.

A `Cost` and a `Cooldown` effect are applied to the owner. An ability whose `Cost` or `Cooldown` effect declares an `area` (§17.3) is an authoring error of the same kind: a runtime MUST refuse to grant it and report the reason. An ability whose `Cost` or `Cooldown` effect lists `removeEffectsWithTags` (§9.1) is an authoring error of the same kind: a Commit cannot stage the removals it would make (§8.4). A runtime MUST refuse to grant it and report the reason.

#### Cost check

A Cost effect MUST be `Instant`. The cost is *affordable* when, for every Attribute the Cost effect modifies, applying the effect’s Modifiers for that Attribute to its Base Value in authored order **without clamping** (§5.2) leaves a value greater than or equal to the Attribute’s resolved `min` — or greater than or equal to `0` when the Attribute declares no `min`. Magnitudes are evaluated exactly as they would be on application (§9.4.2), so an `AttributeBased` cost is checked at its current value. An ability with no `cost` is always affordable.

A cost that cannot be worked out is not affordable. That is the case when a magnitude of the Cost effect cannot be evaluated (§9.1 test 3: a missing `SetByCaller` key, a backing Attribute the GC it is read from does not register), and when a Modifier of the Cost effect names an Attribute the owner does not register: a resource the owner does not have cannot be spent. The second case differs from an ordinary application, where such a Modifier is skipped (§9.1): a cost is always paid by the owner of the ability, so a missing Attribute is a mistake in the data and not a target the author could not foresee. The check answers `false` in both cases and raises no error.

``` typescript
function CanActivateAbility(spec: AbilitySpec, target?: GameplayController): boolean {
  const ability = spec.AbilityClass;
  if (!IsStillGranted(spec)) return false;
  if (ability.instancing === "Single" && HasActiveOrPendingAttempt(spec)) return false;
  const ownerTags = GC.GetOwnedTags();

  if (!ownerTags.HasAll(ability.activationRequiredTags)) return false;
  if (ownerTags.HasAny(ability.activationBlockedTags)) return false;

  // Blocked by another active ability on this GC
  for (const other of GC.GetActiveAbilities()) {
    if (ability.abilityTags.HasAny(other.AbilityClass.blockAbilitiesWithTags)) return false;
  }

  // Cooldown: any tag granted by the Cooldown effect is present
  if (ability.CooldownEffect && ownerTags.HasAny(ability.CooldownEffect.grantedTags)) return false;

  // Cost: unclamped result stays at or above the floor
  if (ability.CostEffect && !CanAffordCost(spec)) return false;

  if (target && ability.maxRange > 0 && !WithinRange(GC, target, ability.maxRange)) return false;
  if (target && ability.target && !MatchesAffiliation(GC, target, ability.target)) return false; // §17.2; a named target that no longer exists matches nothing
  return true;
}

function CanAffordCost(spec: AbilitySpec): boolean {
  const cost = MakeOutgoingSpec(spec.AbilityClass.CostEffect, spec.Level);
  const scratch = new Map<AttributeReference, float>();
  for (const modifier of cost.EffectClass.modifiers) {
    if (!GC.HasAttribute(modifier.attribute)) return false;       // a resource the owner lacks
    if (!CanEvaluateMagnitude(modifier, cost)) return false;      // §9.1 test 3
    const base = scratch.get(modifier.attribute) ?? GC.GetBaseValue(modifier.attribute);
    scratch.set(modifier.attribute, ApplyOperationUnclamped(base, modifier, cost)); // §5.2
  }
  for (const [attribute, value] of scratch) {
    if (value < (GC.ResolveMin(attribute) ?? 0)) return false;
  }
  return true;
}
```

### 8.4 Commit Phase

Commit is the serialized point at which authoritative resources are consumed and cooldowns begin. Recheck mutable activation requirements immediately before it, excluding only the current attempt from the pending-conflict check. Check and commit MUST run on the same GC mutation executor, without a yield between them. A failed commit MUST leave no partial cost, cooldown, or activation-tag effects and MUST NOT enter Active. Speculative client commit is reversible through §13.5. A `Cost` or `Cooldown` effect a predicting client refuses as `AuthoritativeOnly` does not fail the speculative commit (§13.7). Once authoritative commit succeeds:

1.  Cost Effect is applied (resources consumed)

2.  Cooldown Effect is applied (cooldown tag granted)

3.  Activation Owned Tags are granted

4.  Every other active ability on the same GC whose `abilityTags` match a tag in this ability’s `cancelAbilitiesWithTags` is cancelled (§8.6): every active attempt of every matching grant, in attempt order (§8.6)

5.  Ability proceeds to execution: its `tasks` start (§10.7)

Commit is performed by the runtime, once, before any ability logic runs. An ability does not commit itself: there is no point in an ability’s own execution at which cost and cooldown are still unpaid. An ability ends when its task sequence completes (§10.7), when its own logic calls `EndAbility`, or when it is cancelled (§8.6). Ending removes the owned-tags effect and nothing else: Effects the ability applied keep their own duration unless a task removes them.

``` typescript
function CommitAbility(spec: AbilitySpec): boolean {
  // Internal GC transaction: defer callbacks until the attempt is terminal (§8.8).
  // On any failure roll back staged effects and return false.
  const transaction = BeginCommitTransaction(spec);
  if (!RecheckMutableRequirements(spec, spec.AttemptId)) return transaction.Fail();
  // Apply cost
  if (spec.AbilityClass.CostEffect) {
    const costSpec = MakeOutgoingSpec(spec.AbilityClass.CostEffect, spec.Level);
    if (!transaction.StageEffect(costSpec)) return transaction.Fail();
  }

  // Apply cooldown
  if (spec.AbilityClass.CooldownEffect) {
    const cooldownSpec = MakeOutgoingSpec(spec.AbilityClass.CooldownEffect, spec.Level);
    if (!transaction.StageEffect(cooldownSpec)) return transaction.Fail();
  }

  // Grant activation tags via an auto-generated Infinite Effect.
  // Direct tag mutation is prohibited (§3.1); all tag state flows through Effects.
  if (!spec.AbilityClass.activationOwnedTags.IsEmpty()) {
    const ownedTagsSpec = MakeOwnedTagsEffect(spec.AbilityClass.activationOwnedTags, spec.Level);
    // On commit the runtime keeps a reference to it as spec.ActiveOwnedTagsEffect.
    if (!transaction.StageOwnedTagsEffect(ownedTagsSpec)) return transaction.Fail();
  }

  if (!transaction.Commit()) return false;

  // After the commit is durable: interrupt the abilities this one cancels.
  for (const other of GC.GetActiveAbilities()) {
    if (other !== spec && other.AbilityClass.abilityTags.HasAny(spec.AbilityClass.cancelAbilitiesWithTags)) {
      CancelAbility(other.Handle);
    }
  }
  return true;
}
```

### 8.5 Costs and Cooldowns as Effects

Costs and Cooldowns are NOT separate variables but are implemented as specialized Gameplay Effects.

#### Cost Effect Pattern

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json
name: "GE_Fireball_Cost"
durationPolicy: Instant
modifiers:
  - attribute: "Mana"
    operation: Add
    magnitude:
      type: AttributeBased
      backingAttribute: "ManaCostMultiplier"  # 1.0 by default
      source: Source
      coefficient: -50.0  # Negative to subtract: 50 Mana × the caster's multiplier
```

#### Cooldown Effect Pattern

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json
name: "GE_Fireball_Cooldown"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 5.0  # 5 second cooldown
grantedTags:
  - "Cooldown.Ability.Fireball"
```

This pattern enables external modification of costs and cooldowns. Because the cost above reads the caster’s `ManaCostMultiplier` attribute (default Base Value `1.0`), a "Mana Efficiency" buff lowers every cost authored this way by modifying that one attribute:

``` yaml
$schema: https://ugas.jbltx.com/v1.0.0-draft.37/schemas/gameplay_effect.json
name: "GE_ManaEfficiency_Buff"
durationPolicy: HasDuration
duration:
  type: ScalableFloat
  value: 30.0
modifiers:
  - attribute: "ManaCostMultiplier"
    operation: Multiply
    magnitude:
      type: ScalableFloat
      value: 0.75  # -25%: ManaCostMultiplier 1.0 -> 0.75, Fireball costs 37.5
```

A cost authored as a constant `ScalableFloat` is not affected by such a buff: an Effect only ever modifies Attributes, so a cost is adjustable exactly when its magnitude is derived from one.

### 8.6 Cancellation and Interruption

An active Ability is cancelled by:

1.  *Self-Cancellation*: Ability logic calls EndAbility(true)

2.  *External Cancel*: Another system calls CancelAbility on the GC

3.  *Cancel Tags*: Another ability on the same GC commits, and its `cancelAbilitiesWithTags` matches this ability’s `abilityTags` (§8.4)

4.  *Owner Teardown*: The owning GC is destroyed or deactivated (§4.3). Deciding *when* that happens — for example that an Actor dies when `Health` reaches zero — is title logic, not something the GC infers from an Attribute value (§15.5)

5.  *Ungrant*: The ability is removed from the GC while active

Cancelling an active ability MUST, in this order:

1.  cancel the task that is currently waiting, and skip every task after it — except *cleanup tasks*, which still run, in declaration order (§10.7);

2.  remove the owned-tags effect;

3.  call the ability’s end handler with `wasCancelled = true`.

*Attempt order* is the order in which the attempts of a GC were started. An attempt starts when it passes the checks of §8.3: it commits at once, or it enters `PendingConfirmation` (§8.8.1), and then it keeps the place it took when it commits later. Wherever several attempts are ended together they are ended in attempt order, each in its own way: an active attempt is cancelled, a pending one is retired with outcome `Cancelled` (§8.8.2). A restore and a world load are the exception: they end the active attempts with no event and no task, and drop the pending ones (§8.8.1, §14.4, §14.6). On a predicting client, an attempt stopped by §13.4 rule 5 is ended without its cleanup tasks.

`CancelAbility` names a grant. With `instancing: Multiple` it cancels every active attempt of that grant, in attempt order.

Removing a grant (case 5) cancels its active attempts the same way and retires its pending attempts (§8.8.1), then removes the grant. When several grants are removed together, such as the grants an effect instance holds (§9.8), their attempts are ended in attempt order, across those grants.

Cancellation after Commit refunds nothing. The cost stays spent and the cooldown keeps running, because both are ordinary Effects that were applied at Commit and are not owned by the activation. Effects the ability applied through its tasks likewise keep their own duration unless a cleanup task removes them. An attempt cancelled *before* Commit (while `PendingConfirmation`, §8.8.5) has consumed nothing and has nothing to clean up.

``` typescript
function CancelAbility(handle: AbilitySpecHandle): void {
  const spec = GetAbilitySpec(handle);
  if (!spec.IsActive) return;

  // Stop the waiting task, then run the remaining cleanup tasks in order (§10.7).
  CancelCurrentTask(handle);
  RunRemainingCleanupTasks(handle);

  // Remove activation tags by removing the Effect that granted them.
  // Direct tag mutation is prohibited (§3.1).
  if (spec.ActiveOwnedTagsEffect) {
    RemoveGeneratedEffect(spec.ActiveOwnedTagsEffect);
    spec.ActiveOwnedTagsEffect = undefined;
  }

  // Call ability's end handler
  spec.AbilityInstance.EndAbility(true /* wasCancelled */);

  spec.IsActive = false;
}
```

### 8.7 Schema Definition

``` yaml
Ability:
  name: string                    # Required: Unique identifier
  description: string             # Short form of metadata.description; not both (§1.3)

  abilityTags: [string]           # Tags describing this ability
  blockAbilitiesWithTags: [string]  # Abilities with these tags cannot activate while this is active
  cancelAbilitiesWithTags: [string] # Active abilities with these tags are cancelled on Commit
  activationRequiredTags: [string]  # Owner tags required for activation
  activationBlockedTags: [string]   # Owner tags that block activation
  activationOwnedTags: [string]     # Granted to the owner while active

  cost: string                    # Instant effect name for cost
  cooldown: string                # Durational effect name granting a Cooldown.* tag
  instancing: enum                # Single (default) | Multiple
  maxRange: number                # Targeting range (§17.3); absent or 0 = no range gate
  target: enum                    # Any | Allied | Hostile | Neutral | SelfOnly | ExcludeSelf (§17.2); a task's default affiliation (§10.8)

  asyncValidation:                # Optional: async server validation (§8.8)
    required: boolean             # If true, route through PendingConfirmation
    kind: string                  # AntiCheat | RemoteInventory | Entitlement | Custom
    timeoutMs: number             # Positive monotonic ms; omitted uses finite adapter default
    predicted: boolean            # Async-validated abilities only: the client may predict (§8.8.4). Others need no flag (§13.4)

  tasks:                          # Sequential task definitions (§10.7)
    - type: string                # Task type name (§10.8)
      params: object              # Task-specific parameters

  effects:                        # Short form of tasks; not written beside them
    - effect: string              # Effect name; a string entry is {effect: <string>}
      target: enum                # Self (default) | Target

  metadata:
    displayName: string
    description: string
    icon: string
```

An ability whose tasks only apply effects MAY write `effects` instead of `tasks`, a list of at least one entry. Each entry is an effect name, or `{effect, target}` with `target` `Self` (the default: the GC that owns the ability) or `Target`. The list is the short form of a `tasks` list with one task per entry, in listed order: `ApplyEffectToOwner` for `Self` and `ApplyEffectToTarget` for `Target`, each with `params: {effectClass: <effect>}` and nothing else (§10.8). `effects: [GE_ManaSurge, {effect: GE_FireballDamage, target: Target}]` stands for that `tasks` list (§1.3). A document does not write both `effects` and `tasks`.

An entry’s `target` says which party gets the effect; the ability’s root `target` says who that party may be. A `Target` entry is an `ApplyEffectToTarget` with only `effectClass`, so it takes the ability’s `target` as its affiliation (§10.8):

``` yaml
name: GA_Mend
target: Allied
maxRange: 10
cost: GE_MendCost
effects:
  - { effect: GE_Mend, target: Target }
```

`Allied` includes the owner, so this heal can land on its caster.

### 8.8 Asynchronous Validation and Predicted Activation

An activation may require an asynchronous server-side decision (anti-cheat, remote inventory, or entitlement). The optional `asyncValidation` marker selects this path. When `required` is absent or false, activation retains the synchronous §8.3 → §8.4 path. `predicted` concerns only abilities that require asynchronous validation: it defaults to false, and true requires `required: true`. An ability with no asynchronous validation needs no marker. The owning client MAY predict its activation under §13.4, because the server decides it with the same synchronous checks the client runs. `kind` remains an extensible adapter-defined string.

#### 8.8.1 The PendingConfirmation State

An activation passing §8.3 with `asyncValidation.required == true` MUST enter `PendingConfirmation` before authoritative Commit. While pending it MUST NOT consume cost, start cooldown, grant `activationOwnedTags`, or execute authoritative gameplay Tasks. `IsActive` is false, but the pending attempt blocks another activation of a single-instance ability. Presentation-only wind-up is permitted. Multiple-instance abilities require distinct attempt records; one shared `spec.State` cannot represent several concurrent validations.

A request names the grant it activates, by its handle (§4.5): a GC that holds two grants of one ability has two targets, and nothing in this section chooses between them. A request always carries a grant handle, never only a name. A client that activates by name (§8.3) chooses the grant before it makes the request: when it predicts, the grant whose attempt activated in its prediction; otherwise the first grant in grant order (§8.1) whose checks (§8.3) pass on its own state, without committing anything; when none passes, the first grant in grant order. The request is sent in every case (§13.4); a GC that holds no grant of the ability fails the Granted check locally and sends none. The server attempts the named grant only; it does not try the other grants of that ability.

Every activation has an immutable attempt ID distinct from its grant handle, even without client prediction. Callbacks, timeout/cancel messages, and prediction keys identify that attempt. For an activation a client requested, the attempt ID on the wire is the `(Base, Sub)` of its `PredictionKey` in that epoch (§13.8.1), and the request for a Base is one message (§13.4). IDs MUST NOT be reused within an epoch; stale messages cannot apply to a new attempt on the same grant. Ungrant, owner death/destruction, or disconnect MUST retire affected pending attempts and release their timers/reservations according to the adapter contract. A restore of the owner (§14.4) and a world load that ends it (§14.6) do not retire its pending attempts: they drop them, with no outcome reported and no event. Their timers and reservations are released, and a result that arrives later for one of their IDs applies to nothing. A drop is not an exit of §8.8.2 and has no terminal result. The IDs stay used: a GC created later with the same identity does not issue one of them in that epoch, or, for an ID the runtime allocated itself (§13.4), for as long as a result for it can arrive. An authority that restores a GC or loads a world retires the epoch of each client with a request pending on it, as a disconnect does, and the client predicts again only from a new epoch and a fresh checkpoint (§13.8.6).

An explicit `timeoutMs` MUST be finite and greater than zero. If omitted, the adapter MUST supply and document a finite positive default. The server sets the deadline from its own monotonic clock at entry to pending. Timeout is elapsed real time, unaffected by gameplay pause or time scale. Async success at or after the deadline is failure, even if the timeout callback has not yet run. Client prediction has its separate, usually shorter, §13.8.2 window.

The default timeout is a real-time duration in milliseconds, as `timeoutMs` is. Neither is tick time (§9.2), which pauses and scales. A runtime with no clock of its own — a headless runtime, a test, a replay — takes the monotonic clock from its host.

Timeouts are delivered in a fixed order (normative):

1.  Several timeouts that are due are delivered in deadline order, and for equal deadlines in the order their attempts entered `PendingConfirmation`.

2.  A timeout is not an event of the tick-time clock, so §9.3 rule 4 and §10.7 rule 8 do not place it. Where one call advances both clocks — a host that drives the monotonic clock from its update, a replay — the runtime first processes every tick-time event that call makes due, then delivers the timeouts due at the new monotonic time.

#### 8.8.2 Transition Table

| From | To | Trigger |
|----|----|----|
| Validating | Commit → Active | Synchronous-only checks and commit succeed. |
| Validating | PendingConfirmation | Async required; synchronous checks pass; reserve an attempt ID. |
| Validating | Granted | Check/commit fails; no partial mutation survives. |
| PendingConfirmation | Commit → Active | Matching attempt succeeds before deadline, mutable requirements still pass, and commit succeeds. |
| PendingConfirmation | Granted (Fail) | Validation failure, deadline expiry, failed recheck, or failed commit. |
| PendingConfirmation | Granted (Cancel) | Cancellation, interruption, ungrant, or owner teardown wins before commit. |
| Speculative Active | Reconciled state | Authoritative success or failure via §13.5; local cost/timing may differ. |

Pending failure/cancellation consumes no authoritative resources. All exits terminalize the attempt exactly once. A terminal result cannot change merely because another callback arrives. A rejected parent attempt rejects dependent predicted children per §13.8.4.

#### 8.8.3 Path A — Server-Authoritative Async Validation (No Prediction)

Validation completion, timeout, cancellation, and commit MUST be serialized on the GC mutation executor. Checking an ID/state on a worker thread and committing later is not sufficient. After the wait, recheck grant/owner validity, tags, cost, cooldown, target eligibility, and any validation-result expiry. Ignore only the current attempt in the pending-conflict check. The recheck and §8.4 transaction cannot yield; two abilities cannot spend the same last resource.

``` typescript
function StartAsyncActivation(spec: AbilitySpec, request: ActivationRequest): void {
  // Runs on the GC mutation executor; SubmitOnce retransmits share request identity.
  if (ReturnExistingOutcomeIfDuplicate(request)) return;
  if (!CanActivateAbility(spec)) { RejectOnce(request); return; }
  const attempt = RegisterPendingAttempt(spec, request, EffectiveTimeout(spec));
  // Register pending state and timer BEFORE invoking a possibly synchronous callback.
  BeginAsyncValidation(attempt.Id, result =>
    GC.EnqueueMutation(() => ResolveValidation(spec, attempt.Id, result)));
}

function ResolveValidation(spec: AbilitySpec, id: AttemptId, result: ValidationResult): void {
  const attempt = GetPendingAttempt(spec, id);
  if (!attempt) return; // A cancelled, B pending: A's result cannot act on B.
  if (!result.ok || MonotonicMillis() >= attempt.Deadline ||
      !RecheckMutableRequirements(spec, id) || !CommitAbility(spec)) {
    TerminalizeBeforeCallbacks(attempt, Rejected); // invalidate ID; cancel timer; cleanup
    PublishOutcomeOnce(attempt);
    return;
  }
  TerminalizeBeforeCallbacks(attempt, Accepted);
  ActivateAbility(spec);
  PublishOutcomeOnce(attempt); // complete group update, including authoritative state
}
```

Commit stages effects and defers reentrant callbacks until terminalization. Cancellation processed before commit invalidates the attempt first, then attempts to abort the remote validation. Aborting is best effort: late results MUST be discarded. Cancellation processed after successful commit follows §8.6’s active-ability cancellation policy, including its cost/cooldown rules (nothing is refunded); it cannot retroactively turn success into an uncommitted attempt.

Remote inventory reservations or purchases require an adapter-defined idempotent reserve/commit/release protocol using the attempt ID. A local gameplay rollback cannot undo an external service transaction. The adapter MUST not treat an irreversible remote operation as speculative client work.

#### 8.8.4 Path B — Client-Side Prediction

Predicting an activation that requires asynchronous validation is an authoring decision, because the client cannot evaluate the validation. When `asyncValidation.predicted == true`, the owning client MAY speculatively commit while the server holds PendingConfirmation. Use exactly the §13.4 request/prediction procedure: capture before any mutation, check eligibility and finite limits, then submit once whether or not prediction was possible. A window guard MUST NOT return before authority submission. The authoritative server commits only after successful validation and rechecking requirements.

Both success and rejection feed the §13.5 reconciliation procedure, using the attempt’s group and authoritative state revision. Success does not mean “no change”: cooldown timing, cost, targets, or intervening server state may differ. Rejection removes the speculative cost, cooldown, tags, and dependent effects. Do not restore an old attempt snapshot over later confirmed changes; rebuild the eligible replay suffix instead.

A group result includes all Sub outcomes (§13.8.4). Parent success with child failure is permitted, but accepted children require accepted ancestors. Pending validation prevents a terminal group result and cannot advance the resolved-input watermark.

#### 8.8.5 Interaction with Cancellation, Interruption, and the Prediction Window

Cancel a pending authoritative attempt by matching ID, invalidate it before cleanup, stop its timer, and emit at most one terminal result. It has no committed cost/cooldown to reverse and no ActivationOwnedTags effect to remove. Stale success, cancellation, and timer callbacks MUST NOT affect a later attempt on the same grant.

Client cancellation of a predicted attempt ends the local activation as §8.6 ends an active ability, inside the speculation: its waiting task is cancelled and its cleanup tasks run, its owned-tags effect is removed, and its presentation stops. The speculative cost and cooldown stay, because the server may already have committed and a cancellation after Commit refunds nothing (§8.6). The client sends an idempotent cancel that names the attempt. The server determines whether cancel or commit won. If cancel won, the attempt’s outcome is Rejected and reconciliation removes the speculative cost and cooldown. If commit won, State carries them.

The cancellation is recorded with the attempt’s identity and is not undone by rollback. Whenever the attempt is replayed, and whenever an installed State still holds it active (State names its attempts, §13.8.6), the client ends it again without cues. A replay ends it immediately after the attempt’s nodes are re-activated, not at the frame where the cancel was first made: the nodes pay their cost and cooldown and keep no owned tags. Ending it again, by replay or in an installed State, is the full local end of §8.6 inside the client’s state: the waiting task is cancelled, the remaining cleanup tasks run and the owned-tags effect is removed; only cues are suppressed. When an installed State holds a pending asynchronous validation request (§8.8) for such an attempt, the client treats that request locally as terminal with outcome `Cancelled` and does not wait for it. A late confirmation therefore MUST NOT resurrect an ended/cancelled local activation or emit its cues again. The record is retired when the attempt’s request has passed the resolved-input watermark and an installed State no longer holds the attempt active, or when the epoch is retired. Terminal information survives local rollback until safe to retire under §13.8.5.

Prediction expiry restores authoritative state and retires speculation; it does not cancel the remote request. Late authority may update state once but cannot execute the activation a second time. An ability whose expected validation delay exceeds the prediction window SHOULD use Path A to avoid routine visual correction.
