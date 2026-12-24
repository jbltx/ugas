## 13. Network Replication

### 13.1 Replication Architecture

UGAS defines a client-server replication model where:

- The server is authoritative for all gameplay state

- Clients receive replicated state updates

- Clients may predict state changes locally

- Server reconciles predicted state with authoritative state

``` mermaid
sequenceDiagram
    accTitle: Server authority and client prediction
    accDescr: The server replicates its authoritative Gameplay Controller to the client proxy. The client predicts from local input and sends it to the server, which reconciles the client with authoritative state.
    participant Server as Server GC (Authority)
    participant Client as Client GC (Proxy)
    Server->>Client: Replicate
    Note over Client: Local input / prediction
    Client->>Server: Predicted input
    Server->>Client: Reconcile
```

### 13.2 Replication Modes

| Mode      | Effects    | Cues | Tags | Attributes | Use Case                    |
|-----------|------------|------|------|------------|-----------------------------|
| `Minimal` | None       | All  | All  | None       | AI entities, distant actors |
| `Mixed`   | Owner only | All  | All  | Owner only | Player characters           |
| `Full`    | All        | All  | All  | All        | Single-player, debugging    |

Minimal Mode  
Only Cue triggers and Tag changes are replicated. Effects and Attributes are server-only. Suitable for AI entities where clients don’t need full state.

Mixed Mode  
Full replication to the owning client; minimal replication to others. The standard mode for player characters in multiplayer games.

Full Mode  
Complete replication to all clients. Used for single-player games or debugging. Higher bandwidth cost.

### 13.3 Bandwidth Optimization

#### Delta Compression

Only changed values are transmitted:

``` typescript
struct ReplicatedAttributeSet {
  /** Bitmask of changed attributes since last update */
  DirtyMask: uint32;

  /** Only changed attribute values */
  ChangedValues: float[];
}
```

#### Dirty Bit Tracking

Attributes track their dirty state:

``` typescript
function SetBaseValue(attribute: Attribute, newValue: float): void {
  if (attribute.BaseValue !== newValue) {
    attribute.BaseValue = newValue;
    attribute.IsDirty = true;
    this.DirtyAttributes.add(attribute);
  }
}
```

#### Quantization

For bandwidth-critical scenarios, attribute values MAY be quantized:

``` typescript
struct QuantizedHealth {
  /** 0-255 representing 0-100% health */
  HealthPercent: uint8;
}
```

### 13.4 Client-Side Prediction

A client MAY predict an owned GC’s ability activation when it has the replayable state, server-assigned seed, and capacity required by §13.8. An ability with `asyncValidation.required: true` is predicted only when it also sets `predicted: true` (§8.8.4). Any other owned activation may be predicted. Prediction is optional; submitting an otherwise valid input to authority MUST NOT depend on being able to predict it.

``` typescript
function TryActivateAbility_Predicted(handle: AbilitySpecHandle): void {
  const request = NewActivationRequest(handle); // next Base; the root is node (Base, Sub 0), even without prediction
  if (CanPredict(request)) {
    const before = CaptureState();             // BEFORE cost, tags, tasks, or effects
    RegisterPrediction(request, before);
    if (!TryActivateAbility_Local(handle, request.Key)) {
      RestorePredictionState(before);          // undo partial speculative work
      RetireLocalSpeculation(request);
    }
  }
  SubmitOnce(request); // one message per Base with all its nodes; authority fallback also submits; retransmits reuse the Base
}
```

An *activation request* is the unit a client sends. There is one per independent input, identified by its `Base` (§13.8.1). It names the root activation as node `Sub 0` and lists every dependent activation the client made in the same frame as a further node `(Sub, ParentSub)`, each with the grant it activates and the client input it consumes (a by-name activation names one grant, §8.8.1). A client that does not predict sends the root node alone. A dependent activation made while a root executes adds a node to that root’s request; it does not allocate a Base and is not sent on its own. It is a node whether or not it passes its checks on the client: a node that fails a check, at the first prediction or at a replay, stays listed with its Sub and is ineligible (§13.8.5), and Subs are not renumbered, because as for a root the client’s state may be stale and the node gives the server’s own activation an identity. A dependent by-name activation (§8.3) of an ability the GC holds no grant of adds no node and takes no Sub: it fails the Granted check locally (§8.8.1) and there is no grant to name. The request is sent once, after the root’s same-frame execution has finished or its prediction has been unwound, so its node list is complete. A retransmission repeats the same Base and the same nodes.

The server executes the root. It MUST NOT activate a dependent node because the request lists it: a dependent activation happens on the server only when the server’s own execution causes it (§13.7). The server gives each such activation the Sub of the listed node that has the same ParentSub and grant, in Sub order. A listed node with no such activation is Rejected. An activation with no listed node has no outcome and appears only in State.

On the wire, the attempt ID of §8.8.1 for a client-requested activation is `(Base, Sub)`, within the Epoch and OwnerGC of the message that carries it. A runtime MAY keep its own attempt handle; it maps to that pair one to one. Outcomes, cancel messages and the attempts recorded in a `PredictionSnapshot` use the pair. An attempt the server started on its own has a server-allocated ID, which is never a `(Base, Sub)` pair of the epoch and never appears in `Outcomes` or `IncludedBases`.

`CanPredict` includes the window/capacity checks, synchronous activation requirements, replayable tasks and external inputs, and the predictability of known calculations, counted by the participation of §9.5 rule 4. A non-predictable dependency may be found after the root’s execution starts: a dependent activation is found, before its Commit, to apply an effect that has a `Predictable = false` calculation, a predicted activation applies such an effect (§9.5 rule 4), or a predicted activation runs a query marked non-predictable (§17.7). The client then acts as follows:

1.  **What is unwound.** For an activation of a request the journal holds, the client MUST unwind the activation in which the dependency is found and its dependent descendants (§13.8.5). It MAY unwind the other activations of the same request. It MUST NOT unwind an activation of any other request. An unwound activation loses every change it made to the owning GC, every draw it made (§9.5 rule 3) and every presentation overlay it created (§13.8.4): the client is left in the state a replay of its journal gives with the unwound activations ineligible (§13.8.5). What that replay refuses or cannot rebuild follows §13.8.5 and is not a discard under this rule. The cue notifications the unwind sends are those of a rollback (§13.8.5): by the net result.

2.  **The request.** The request keeps its Base and its nodes: an unwound activation stays listed with its Sub, as a node that fails a check does. A request not yet sent is sent once, as any request. A request already sent is not sent again, and nothing is sent about the find: a retransmission repeats the same message. The client MUST NOT submit a second logical activation.

3.  **Afterwards.** The unwound activations leave the replay journal and MUST NOT be predicted again: no replay runs them, including a replay from a State that does not yet represent their Base (§13.8.6). Their result reaches the client as the result of any activation it did not predict, by the outcomes of the Base and by replication.

4.  **The authority.** The core protocol sends nothing about the find, and the authority does nothing different. It handles the request as any request: each activation it gives a listed Sub draws from the stream of (`Seed`, `Sub`).

5.  **An activation that is not in the journal.** When the activation is one State gives the client (a Base already incorporated whose attempt goes on from State, or an attempt the authority started), rule 1 does not apply and nothing is unwound. The client does not make that application or run that query, and runs no further task of that attempt, cleanup tasks included. What the attempt did before stands, in the same step too, and the attempt stays stopped until an update’s State replaces it. It stops, where an instance State gives goes on without its calculations (§13.8.6), because what the attempt does next may depend on the result the client cannot have. The task that makes the find stops where it is: when it applies the effect to several GCs, the applications it already made stand and it makes no other. No cleanup task of a stopped attempt runs on the client, whoever ends the attempt: a local cancel, a cancel by another predicted ability (§8.6) or the destruction of the GC. The attempt otherwise ends as any attempt does, and what it owns is removed; the authority runs its cleanup tasks and their result replicates. That an attempt is stopped is client-local and no part of State. It holds through the client’s own restores of a checkpoint (§13.8.5).

The same holds for a dependency found during a replay, in an activation it runs again or in a replayed step. This is not a window expiry (§13.8.2): the client discards nothing the rules above do not name.

### 13.5 Server Reconciliation

Confirmation does not imply identical state: costs, targets, cooldown timing, or intervening server effects can differ. Success and failure both use the authoritative update protocol of §13.8.6. Restoring an old per-ability snapshot over current state is insufficient when predictions overlap.

``` typescript
function OnAuthoritativeUpdate(update: PredictionUpdate): void {
  // Foreign epoch/owner, or a revision that is not newer: ignore (idempotent, §13.8.6).
  if (!MatchesEpochAndOwner(update) || !IsNewerRevision(update)) return;
  // Malformed, partial or dependency-violating outcome set, or an invalid watermark:
  // resynchronize; never reconcile partially (§13.8.4, §13.8.6).
  if (!ValidateOutcomesAndWatermark(update)) {
    DiscardSpeculationAndPresentation();       // back to the last confirmed baseline
    AwaitResynchronization();                  // update.State is NOT installed; revision, request
    return;                                    // identities and input allocation are unchanged
  }
  AcceptTerminalOutcomes(update);              // once; receipt is not resolution
  const suffix = FindCompleteReplaySuffix(update);
  InstallAuthoritativeState(update.State);     // includes unrelated server-originated effects
  if (suffix == null || !WithinReplayBudget(suffix)) {
    DiscardSpeculationAndPresentation();
    AwaitResynchronization();                  // never replay a truncated history
    return;
  }
  for (const frame of suffix) {
    ReplayOwningGC(frame, update.Outcomes);    // original IDs; no RPCs or duplicate cues
  }
}
```

An update is handled in one of three ways. One from a foreign epoch or owner, or whose revision is not newer, is ignored. One whose outcome set is malformed, partial, or accepts a child of a rejected parent, or whose watermark is invalid, MUST trigger resynchronization (§13.8.4, §13.8.6): the client discards speculation, keeps its last confirmed baseline, and installs nothing from that update. Only a valid update is installed and replayed over.

Replay MUST exclude inputs already incorporated in the checkpoint, rejected attempts and all their dependent descendants, and activations unwound for a non-predictable dependency (§13.4). A Base with a terminal outcome in the update is incorporated (§13.8.6). Applying a newer update MUST NOT erase unrelated confirmed state. Old/duplicate revisions cannot overwrite newer state. Visual blending MAY hide corrections, but cannot change the authoritative gameplay result.

### 13.6 Replication Frequency Recommendations

| Actor Type | Update Rate | Notes |
|----|----|----|
| Player Character (LAN / low-latency) | 60-100 Hz | High frequency for responsive feel |
| Player Character (mobile / high-latency) | 20-30 Hz | Reduce to manage bandwidth; compensate with aggressive client-side prediction |
| Important AI | 30-60 Hz | Moderate frequency |
| Distant Actors | 10-20 Hz | Lower frequency acceptable |
| Static Objects | On Change | Event-based only |

> *High-latency guidance:* On connections with RTT \> 150 ms (common on mobile or cross-region play), implementations SHOULD lower the player-character replication rate to 20-30 Hz and increase prediction window depth accordingly. Attribute and Tag state SHOULD be sent at a lower rate than position to prioritise movement responsiveness. Dead-reckoning or interpolation SHOULD be applied on the receiving end.

### 13.7 Effect Application Authorization

`ApplyGameplayEffectToTarget` is the primary mutation surface of the GC pipeline and therefore a critical security boundary in networked environments.

#### Core requirement

Clients do not send effect applications. The only gameplay request a client sends is an ability activation request (§13.4): its `PredictionKey`, which is its attempt identity on the wire (§13.4), the granted ability it names, and any client-supplied input that ability consumes (for example target data). The server runs the ability on authoritative state and *derives* every effect application from that execution. It MUST NOT accept an effect class, effect spec, level, magnitude or `SetByCaller` value from a client as the content of an application, and clients MUST NOT be permitted to mutate server-authoritative GC state directly.

#### Validation pipeline

Before an effect application derived from a client-originated activation is executed on authoritative state, the server MUST have checked, at minimum:

1.  *Instigator authority* — the instigating GC is owned by the requesting client (or is a server-controlled entity). The owner is bound to the authenticated connection, never read from the payload (§13.8.1).

2.  *Ability ownership* — the request names an ability that the instigator has been granted (i.e., the ability spec exists in the instigator’s granted-ability list).

3.  *Ability is active* — the application is produced by an activation of that ability which the server itself accepted (§8.3) and which has not ended or been cancelled. A request cannot cause an application outside such an activation.

4.  *Target reachability* — the target GC is a legitimate target for the instigator at the time of application (range, line-of-sight, or game-rule checks as appropriate to the title; §17.3).

5.  *Effect class* — the effect is one that the ability’s own definition applies. The request carries no effect class, so there is no client-supplied value to trust.

6.  *Server-recomputed magnitudes* — level, modifier magnitudes, `SetByCaller` values and captured attributes are computed by the server from authoritative state. Values the client computed while predicting are never used.

7.  *Rate* — the activation passed the cooldown and cost checks on server state (§8.3), and the client’s requests stay within the limits the adapter advertises for actions per frame and pending requests (§13.8.2). Requests beyond those limits receive explicit backpressure; they are neither executed nor silently dropped.

If any check fails, the server MUST NOT apply the effect. The client learns the authoritative result — a rejected attempt, or state that does not contain the effect — from the update protocol of §13.8.6 and reconciles any prediction it has already applied locally through §13.5. There is no per-effect reply.

#### Predicted applications

When a client applies an effect locally as part of a predicted activation (under that activation’s `PredictionKey`), the local application is speculative only. Nothing about it is transmitted: the server reaches its own application, or none, by executing the same activation request. Implementations MUST treat predicted effect applications as unconfirmed until the server resolves the prediction key. When the predicted effect targets a GC the predicting client does not own, the additional cross-GC rules of §13.8.4 apply.

Only the authority makes grants. A predicted application of an effect that has `grantedAbilities` applies the effect’s modifiers and tags and makes no grant (§9.8). The grants arrive with the State that holds the instance (§13.8.6), under the handles the authority gave them. The reason is that an activation request names its grant by handle (§8.8.1), so a handle the client invented could name another grant on the authority.

This has a cost. Between a predicted application and the State that carries its grants, the ability is not granted on the client: a trigger of its Input Action finds no grant, and nothing is sent. A runtime MUST NOT predict the grant to hide this.

Only the authority makes the applications of `expirationEffects` (§9.2). A client, predicting or not, that ends an instance by an expiry in a simulated step removes it and applies none of its `expirationEffects`. The instances they start and the writes they make arrive with State (§13.8.6). The reason is that their seeds come from the controller stream, which State does not carry and a client never draws from (§9.5 rule 3, §13.8.6), and that the client may not hold the instigator. These applications are the authority’s own, as a periodic execution is: the validation of this section does not apply to them. A predicting client therefore shows the effect that follows an expiry when that State arrives.

A predicted removal does remove grants, because their handles are known. When the client’s own simulation ends an instance that holds grants, by a task or by an expiry in a simulated step, it removes those grants and cancels their attempts inside the speculation, in the order §9.8 gives. This is not a client cancellation of §8.8.5: nothing is recorded and nothing is sent. A rollback gives the instance, its grants and their attempts back with the checkpoint (§13.8.3).

An application that lists `removeEffectsWithTags` (§9.1) is predicted as any other. On a GC the client owns, its removals are part of the predicted application and are predicted removals, as above. On a GC the client does not own, the application is an overlay and removes nothing (§13.8.4): the result arrives by replication. A client that does not predict the applying effect because it is `AuthoritativeOnly` removes nothing.

``` typescript
// Client: the activation request is the only thing sent (§13.4). Effects the predicted
// ability applies locally stay local; for a non-owned target they create only a
// presentation overlay (§13.8.4).

// Server: validates the request, then executes the ability itself
function Server_OnActivationRequest(connection: Connection, request: ActivationRequest): void {
  const instigatorGC = ResolveOwnedGC(connection, request.Key.OwnerGC);   // 1. instigator authority
  if (!instigatorGC) { RejectOnce(request); return; }
  if (!WithinRequestLimits(connection)) { ReportBackpressure(request); return; }   // 7. rate
  const spec = instigatorGC.FindGrantedAbility(request.Handle);           // 2. ability ownership
  if (!spec) { RejectOnce(request); return; }
  if (!CanActivateAbility(spec, request.Target)) { RejectOnce(request); return; } // 7. cooldown, cost; tags
  ExecuteAbility(spec, request);   // tasks run on the server; applications go through the function below
}

// Server: every effect application the executing ability produces
function Server_ApplyDerivedEffect(
  activation: AbilityActivation,
  effectClass: GameplayEffectClass,
  targetGC: GameplayController
): void {
  if (!activation.IsActive) return;                                       // 3. ability is active
  if (!AbilityDefinitionApplies(activation.Ability, effectClass)) return; // 5. effect class
  if (!ValidateTarget(activation.InstigatorGC, targetGC, effectClass)) return; // 4. target reachability
  // 6. Level and magnitudes come from server state, never from the request
  const specHandle = MakeOutgoingSpec(effectClass, activation.Level);
  ApplyGameplayEffectToTarget(targetGC, specHandle);   // authoritative; replicates per §13.2
}
// The attempt's terminal outcome is published with the complete group result (§13.8.6).
```

#### Authoritative-only effects

Some effects MUST only ever be applied by the server (e.g., spawn effects, death effects, anti-cheat corrections). Such an effect SHOULD be marked by listing `Gameplay.Effect.AuthoritativeOnly` in its `effectTags`, and implementations MUST refuse to apply an effect whose `effectTags` contain `Gameplay.Effect.AuthoritativeOnly` on a client, even speculatively under a prediction key. A `Cost` or `Cooldown` effect refused this way does not fail the speculative Commit (§8.4). A client that refuses such an effect has still drawn its seed when the effect has `executions` (§9.5 rule 3).

### 13.8 Prediction Model (Normative)

This section defines the contract used by §13.4–§13.7 and §8.8. An adapter MUST document its finite limits, supported replay state and negotiated RNG profile. Unsupported prediction falls back to authority; it does not authorize dropping the activation request.

#### 13.8.1 PredictionKey

``` typescript
struct PredictionKey {
  ClientId: uint32;        // bound to the authenticated connection, never trusted from payload
  Epoch: uint64;           // server-issued connection generation
  OwnerGC: GCIdentity;     // stable identity, not a recycled object address
  Base: uint32;            // monotonic per connection epoch, one per independent input
  Sub: uint16;             // 0 for root; 1..65534 for dependent activations
  ParentSub: uint16;       // NONE (65535) only for root
  Seed: uint64;            // server-assigned seed for Base
}
const NONE = 65535;
```

The correlation identity is `(ClientId, Epoch, OwnerGC, Base, Sub)`. `Seed` is validated against the server’s assignment, not used to make a substituted key a new identity. Base values are allocated 1, 2, 3, … in each epoch: one per activation request, predicted or not, with no gaps, and every allocated Base is sent. Zero is not a Base. `ResolvedThrough` (§13.8.6) counts Bases, which is why the allocation has no gaps. The server MUST reject wrong owners/epochs, unknown parents, cycles, duplicate Sub values with different payloads, and values outside negotiated limits. Identical retransmissions MUST return the existing outcome without committing again. Renew the epoch before Base wrap; never allocate `NONE` as a Sub. An exhausted group falls back to authority without reusing keys. Retire old epochs so delayed packets cannot refer to a new activation.

Independent inputs, including two in one simulation frame, obtain distinct Base values. Same-frame activations caused by a root’s attribute/tag/event changes share its Base and Seed, allocate increasing Sub values, and record the actual parent. A later-frame activation depending on an unresolved earlier group MUST run authoritatively unless the adapter supplies an explicit, bounded causal-dependency extension; the core ParentSub field only names a parent within the same Base.

Seed derivation  
The server MUST supply seeds before prediction, either by distributing upcoming seeds or by sharing a root seed and an agreed derivation function. The server MUST validate the assigned seed and RNG profile on each request. Missing or mismatched seed/profile disables prediction. A seed that is not a valid value of its type (on the wire or in a request, anything that is not an unsigned 64-bit integer) is a missing seed. The client does not predict that request, whether or not anything in the activation would draw from the stream; the request goes to the authority as any non-predicted request does. A client MUST NOT predict with such a seed and fail only when the stream is first read. Calculations MUST consume the runtime stream specified in §9.5, never create their own stream. Knowing future seeds can permit selective input timing; server-originated seeds do not prevent this. Hidden or reward-sensitive randomness MUST use server authority.

#### 13.8.2 Prediction Window (Maximum Depth)

| Limit | Recommended default | Measurement |
|----|----|----|
| `MaxPredictionMillis` | 250 ms | Local monotonic time elapsed since the window origin. |
| `MaxPredictionFrames` | 16 | Simulated steps since the window origin, counting the step about to be simulated. Empty-input steps count. |

The *window origin* is the boundary at which the oldest action still in the replay journal (§13.8.5) began: the local monotonic time and frame count just before the oldest retained step, or those at which the oldest retained activation was made. It is the confirmed checkpoint while the journal continues from that checkpoint without a gap, and it moves forward when an update retires the records before its checkpoint. An empty journal has no window.

Both limits MUST be finite and positive. A limit is reached at equality, and reaching either one is expiry. Before simulating a step the client measures both: the local time now elapsed since the origin, and the steps since the origin including this one. If either has reached its limit, the step MUST NOT be simulated. Speculation therefore exists for less than `MaxPredictionMillis` and for at most `MaxPredictionFrames - 1` simulated steps (15 by default), and the journal never holds more than `MaxPredictionFrames` records. Check the limits before each step and activation, and check the time limit even when no step runs and no input arrives. A title MAY configure other limits (including for §13.6’s high latency guidance), but MUST retain finite bounds. Wall-clock adjustments and game-time pause/scale MUST NOT extend the real-time limit.

At expiry the client MUST discard speculative gameplay and presentation, restore the latest confirmed baseline, and await authoritative state. Expiry is not a server rejection or a cancellation. A delayed success may still update replicated cost/cooldown/state; it MUST NOT execute the request twice or resurrect an ended local presentation. Ordinary authority-only requests continue within finite transport/pending-request limits. If those are exhausted, report backpressure explicitly; never silently drop an accepted input or allocate indefinitely.

Adapters MUST also bound actions per frame, children per group, bytes per journal record, pending requests, and snapshot storage. Frames alone do not bound arbitrarily many actions. Limits MUST be advertised/documented; overflow uses authority or explicit backpressure. Clock-only expiry checks MUST NOT append simulation steps to replay history. An adapter that simulates multiple substeps within one frame MUST include those substeps in a finite replay-work budget; a frame limit alone does not bound them.

#### 13.8.3 CaptureState() Scope

Capture the owning GC before the first mutation of each speculative root. Child activations share that root checkpoint. A snapshot MUST be a deep copy or an equivalent immutable checkpoint/undo journal; references to mutable live state are insufficient.

| State | Required contents |
|----|----|
| Attributes | Base and Current values for registered Attribute Sets. |
| Effects | Active and queued effect instances, captured magnitudes, handles, remaining duration, periodic phase/count, execution-policy state, and grant provenance: the handles of the grants each instance holds (§14.3). |
| Abilities | Grants with their handles, active/pending phases, attempt IDs, the reference to each attempt’s `activationOwnedTags` effect (`ActiveOwnedTagsEffect`, §8), cooldown/charge state, and resumable task state. |
| Tags | Owned-tag counts and the effects and abilities responsible for those counts, generated effects included. |
| Random streams | Every stream the GC and its attempts and instances hold on this runtime: the activation stream of each active attempt, the effect stream of each instance that has one, and the controller stream when the runtime has one (§9.5 rule 3). Each is state, increment and raw-draw count, kept with its holder. |
| Replay context | Simulation frame, simulation time, and deterministic scheduler state necessary to resume the above. |

A prediction snapshot is a runtime checkpoint, not a §14 save. It is made and restored by one runtime, in one session, against one data set, and it has no exchange format. It holds everything a save holds for the GC (§14.2), in a form of the runtime’s choice, including the order instances became active, their handles and their captured values. It also holds what a save leaves out: Current values, active attempts, their waiting tasks and their activation streams (§9.5 rule 3). Restoring a checkpoint and restoring a save of the same instant give the same Attributes, effects and tags only when no ability is active; with abilities active, only the checkpoint gives them back, and a save holds the state they would leave if cancelled (§14.2). Pending remote operations are identified by attempt ID; restoring a snapshot MUST NOT restart a remote validation or undo an authoritative cancellation/outcome.

Restoration MUST NOT reapply Instant effects, re-consume costs, send RPCs, invoke gameplay callbacks, or emit cues. Replayable task implementations MUST supply capture/restore behavior; otherwise the dependent activation is non-predictable. Replayed gameplay events needed to rebuild local state run in a replay context that suppresses external side effects and duplicate presentation. Cancellation/ended-presentation records survive rollback.

World/physics state and other GCs are excluded. Spatial query inputs/results belong in the journal (§17.7); they do not expand the GC checkpoint into a world snapshot. Snapshot cost scales with the owning GC’s state size, not just the number of activations. An adapter MAY use delta checkpoints, but MUST preserve these semantics and its declared memory bound.

A checkpoint refers to another GC, as an instigator, a supplied target or the source of a live magnitude, by a reference that still means that GC when the checkpoint is restored. It never refers to it by its position in creation order (§17.2), which is not a name. Restoring a checkpoint does not bring back a GC destroyed since it was taken (§4.3). The restored references to that GC are references to a GC that no longer exists: the instance has no instigator and each of its late `Source` reads keeps the value the checkpoint holds for its Attribute (§9.4.2, §9.9), and the supplied target is not selected (§10.8). They are not linked to a GC created since with the same identity (§4.2).

#### 13.8.4 Multi-Ability and Cross-GC Prediction

A Base resolves with one complete set of terminal outcomes for its Sub keys. A parent may succeed while a child fails, but a child MUST NOT succeed if any ancestor failed. Parent rejection rejects its descendants. The client applies the complete group result atomically; this does not require reversing already committed server effects on unrelated GCs. A group with pending async validation is not terminal. Receipt acknowledgements are not confirmation. Malformed/partial outcome sets MUST trigger resynchronization, not partial reconciliation.

A client predicting an effect on a GC it does not own MAY create a presentation overlay keyed by the prediction identity. It MUST NOT mutate that target’s gameplay Attributes/Tags, run target gameplay callbacks, or use the overlay to trigger another gameplay prediction. Confirm replaces the overlay with replicated presentation; reject, local cancellation, expiry, or the unwind of its activation (§13.4) removes it. Repeated results cannot remove or emit presentation twice. Corrections to the target GC arrive by ordinary replication, never the owner’s rollback. Effects marked `Gameplay.Effect.AuthoritativeOnly` are excluded even from speculative application (§13.7).

A predicted application to a GC the client does not own still draws its derived seed from the activation stream (§9.5 rule 3). The overlay runs no calculation and holds no stream.

#### 13.8.5 Input History, Rollback Retention, and Replay Bounds

``` typescript
struct PredictedInputRecord {
  Frame: uint64;           // the client's count of simulated steps: the record's position in the journal
  SampledAt: number;       // LOCAL monotonic milliseconds at which the record began; never compared to server time
  DeltaTime: number;       // simulation seconds advanced by this record's step; absent when the record has no step
  Actions: OrderedInput[]; // made after the step: action values plus activation requests and original keys
  ExternalInputs: ReplayInputs; // recorded query inputs/results or other reproducible inputs
}
```

Keep one record per simulated step, including idle steps that advance effects/tasks. A record is opened by its step and then collects, in the order they are made, the actions made before the next step. An action made when the current frame has no record (before the first step after a checkpoint, or after recovery) opens a record that has no step. Replay preserves this order: a record’s step, then its actions. The per-frame action limit of §13.8.2 counts the actions of one record.

Retain a complete suffix after the restore checkpoint within BOTH window limits and the configured record/action/byte limits. Replaying MUST use the recorded DeltaTime, input order, keys, seeds, and RNG positions (§9.5 rule 3 says which stream position is restored); allocating new identities or reading current wall-clock time changes the simulation. No RPCs, remote validation calls, or duplicate presentation may escape replay. Before each replayed activation, run every activation check of §8.3 against the corrected state, as `RecheckMutableRequirements` does before Commit (§8.4). The attempt being replayed is excluded from the conflicting-activation check: an attempt that State holds as pending under the same `(Base, Sub)` is that attempt, not a conflict. The first prediction runs the same checks. An activation refused by any of them (grant, conflicting activation, required or blocking tag, a block by an active ability, cooldown, cost, range, target) is ineligible. An ineligible activation and its dependent descendants MUST NOT spend resources or grant tags/cooldowns; remove their speculation while retaining the original authoritative request. Other eligible branches may still replay. An activation unwound for a non-predictable dependency found late (§13.4) is ineligible from then on, at every replay.

A replay emits no cue notification of its own (§12.4). Every `Execute` caused by a replayed frame is dropped, including one the first prediction did not emit. Looping cues follow the net result: once the rollback and replay are complete, for each GC and cue tag the client compares the cue count of §12.4 with the count before the rollback. It sends `Add` if the count went from 0 to at least 1, with the context of the instance that now carries the tag and became active first, and `Remove` if it went from at least 1 to 0, with the context of the instance that carried the tag before the rollback and became active first. No other change of the count sends anything.

If the required suffix is absent, exceeds either limit, depends on non-replayable external state, or cannot resume its tasks, install authoritative state and await a fresh checkpoint. Do not replay a truncated suffix or invent missing steps. A locally failed/aborted prediction is unwound before later independent speculation is rebuilt; its dependent children are dropped.

The replay ring is separate from bounded unresolved-request metadata. A request may remain unresolved longer than the prediction window, but its speculative state may not. Discard expired replay data while retaining request identity until resolution or epoch retirement. Keep terminal outcomes through a contiguous resolved-input watermark; receipt of a request or resolution of a later input cannot advance past an earlier pending input. If retaining identities would exceed the finite request budget, apply backpressure/resynchronize the epoch.

Replay is owning-GC-only: it never advances physics, the world, other GCs, or external services. An adapter MUST bound total replay work by the window and per-step action limits.

#### 13.8.6 Authoritative Updates and Recovery

``` typescript
struct PredictionUpdate {
  Epoch: uint64;
  OwnerGC: GCIdentity;
  Revision: uint64;             // monotonically increasing authoritative state revision
  CheckpointFrame: uint64;      // Frame of the last client step State represents; 0 when it represents none
  ResolvedThrough: uint32;      // highest Base B such that every Base <= B of this epoch is terminal; 0: none. NOT packet receipt
  Outcomes: GroupOutcome[];     // complete per-Base sets of (Sub, ParentSub, Accepted/Rejected)
  IncludedBases: uint32[];      // Bases State represents that have no terminal outcome in this update
  State: PredictionSnapshot;    // owning GC only, including server-originated changes
}
```

An adapter MUST map the checkpoint to the client’s input journal without comparing clocks. `CheckpointFrame` is that mapping: the client does not replay the steps of records with `Frame ⇐ CheckpointFrame` and replays the later ones. Whether an activation is represented is never read from `CheckpointFrame`. It is said by `Outcomes` and `IncludedBases` alone: an activation made in a frame after the checkpoint can be incorporated, and one made before it can still have to be replayed.

A Base with a terminal outcome in the update is incorporated in that update’s State: its Accepted nodes are in State and its Rejected nodes contributed nothing. `IncludedBases` lists every other Base that State represents, including commits beyond a still-pending input and a Base whose root has committed while one of its nodes still awaits validation. The client replays no node of an incorporated Base, so replay never charges it again. A Base on which the server has executed nothing is not listed, and the client keeps replaying it unless it was unwound (§13.4).

The State of an update sent to the owning client lists every attempt that is active or pending on the GC; an attempt that was client-requested is listed with its `(Base, Sub)` identity (§13.4).

State lists every grant of the GC with its handle, and on each effect instance the handles of the grants it holds. When an installed State no longer holds an instance, the instance’s grants and their attempts go with the installation: no cancellation, no cleanup task and no cue of their own, because an installation replaces state and runs nothing. A replayed activation of such a grant then fails the Granted check and is ineligible (§13.8.5).

State names another GC by its identity (§4.2): the instigator of an instance, the supplied target of an attempt. For an instigator that no longer exists on the authority it names none, and carries the last value of each Attribute its late `Source` reads read (§9.4.2), as a save does (§14.3.2). For a supplied target that no longer exists it says so: that is not the same as an attempt with no supplied target (§10.8). A name that matches no GC the client has is a GC that no longer exists.

State also carries random streams, each as a stream state (§9.5.1) on its holder: the activation stream of each active attempt it lists and the effect stream of each instance it lists, and nothing else. A pending attempt has drawn nothing and carries none. State does not carry the controller stream: a client never draws from it under prediction, and it would reveal the seeds of effects the server starts later. A stream is named by its holder (the attempt, the instance’s handle), never by a name of its own. Installing State installs the positions it carries: they replace the client’s own for the attempts and instances State lists. A draw the client then makes, in a replayed step or later, continues from the authority’s position. An effect that a replayed Base applies is not in State; the replay draws its seed again from the activation stream (§9.5 rule 3).

The authority MAY leave a stream out of State (§9.5 rule 4). The client then does not run the Execution Calculations of that stream’s holder; it takes their results from a later update. The same holds, stream or no stream, for an instance State gives the client whose effect has a `Predictable = false` calculation: the client runs none of that instance’s calculations.

Outcomes/identities omitted because they precede the acknowledged resolved watermark need not be repeated. A fresh checkpoint plus watermark must suffice to recover after packet loss; a delta requires its declared base revision.

Only accept a matching epoch/owner and a newer revision with valid, dependency-closed outcomes and nondecreasing watermarks. A duplicate result is idempotent; an older state cannot overwrite newer state. If an unresolved attempt predates the supplied replay boundary and cannot be reconstructed from that checkpoint, use authority recovery rather than replay it against an incompatible state. Lost results are retransmitted under the same request ID or recovered from a fresh authoritative checkpoint. Disconnect retires the epoch and clears local speculation; reconnect requires a new epoch/checkpoint before predicting. `ResolvedThrough` MUST NOT exceed the highest Base allocated in that epoch. An invalid watermark triggers resynchronization without retiring request identities or advancing input allocation.

Example: the input with Base 10 predicts cost 10 from Mana 100, then Base 11 predicts cost 20. Authority rejects input 10 and includes an unrelated Mana +5 effect in its checkpoint (Mana 105). Replaying still-eligible input 11 once yields Mana 85, not 80 or 100. If input 11 is already included, use the authoritative Mana directly without charging it again. If input 11’s child fails, discard only that child’s branch. If the checkpoint’s replay suffix is missing or the window expires, show the authoritative baseline and wait; do not keep the old speculative cost.

The portable examples under `conformance/behavior/` exercise this protocol’s bounded reference model. They do not substitute for engine-specific task/physics/transport integration tests.
