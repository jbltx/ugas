## 17. World & Spatial Model

UGAS is otherwise position-agnostic: Attributes, Tags, Effects, and Abilities describe *what* an entity is and *what happens to it*, not *where* it is. Yet most genres need spatial reasoning — an area-of-effect blast, a weapon’s range, a perception radius, a capture zone. Until now the specification only *gestured* at space: `EffectContext.WorldOrigin` and `HitResult` (§9.9), the `WaitOverlap` / `WaitForTarget` tasks categorised "Spatial" with their tick budgets (§10.3, §10.6), the Avatar’s "spatial position for targeting" (§4.2), and the "range, line-of-sight" reachability check delegated to the title (§13.7). This section makes the spatial model **first-class and normative**.

Like Execution Calculations (§9.5), the spatial model is an **engine seam**: this specification defines the *data model* and the *query contract*; the implementing engine provides the spatial index (uniform grid, BVH, physics scene, tilemap, …) that answers the queries. UGAS does not mandate a partitioning structure — that is the subject of §17.6 — only that the queries defined here are answerable and behave as specified.

> [!NOTE]
> This pillar is appended at §17 (rather than inserted among the Part II pillars) to avoid renumbering §4–§16 and the many cross-references to them, including those in the genre packs. It is nonetheless a core gameplay concept and is intended to be read alongside the Part II pillars.

### 17.1 Spatial Anchors

A **spatial anchor** is the position — and optional orientation — at which a Gameplay Controller exists in the world. Spatial queries operate over anchors, not over GCs directly, so a purely non-spatial GC (an inventory, a party roster, a global rules controller) simply has no anchor and is invisible to spatial queries.

``` typescript
struct SpatialAnchor {
  /**
   * The world position. Units, the up axis and handedness are not fixed by this specification:
   * they are those of the data, and a title fixes them. One thing is fixed: +Z is forward (the
   * facing below).
   */
  Position: Vector3;

  /**
   * Optional orientation, which gives the anchor's facing (below). Identity if absent. A runtime
   * normalises one that is not of unit length; a zero one is the identity (an anchor's orientation
   * can come from a host at run time, where there is no data to refuse; a region's box is data,
   * §17.4).
   */
  Orientation?: Quaternion;

  /** The GC this anchor represents. */
  Owner: GameplayController;
}
```

The Avatar (§4.2) is the canonical source of a GC’s anchor: a spatially-present GC’s anchor position is its Avatar’s world position. A GC MAY also expose an anchor without an Avatar — for example a placement given a `position` (§18.2). `EffectContext.WorldOrigin` (§9.9) is the position of a positional effect application: an area application supplied with one takes it as its origin (§17.3).

The *facing* of an anchor is the vector `[0, 0, 1]` rotated by its `Orientation` ($`q v q^{*}`$, as for a region’s box, §17.4); with no `Orientation` it is `[0, 0, 1]`. Directional queries read it: the cone of an area application (§17.3) and a forward field of view (§17.5). A GC with no anchor has no facing. Data, such as a scene (§18), is written in the data’s frame, in which an identity `Orientation` faces `[0, 0, 1]`. A host converts positions and orientations between its engine’s frame and the data’s, so a placement with no `rotation` faces `[0, 0, 1]` of the data whatever axis its engine calls forward.

- A GC’s anchor, when it has one, MUST reflect its Avatar’s current world position and orientation at the time a query is evaluated.

- An implementation MUST treat a GC with neither an Avatar nor an explicit position as **non-spatial**: it is never returned by a spatial query and never participates in range, zone, or perception checks.

### 17.2 Spatial Query Model

All spatial gameplay reduces to a small set of **queries** over anchors. An implementation MUST provide a query provider satisfying the contract below; how it indexes anchors to answer them efficiently is its own concern (§17.6).

``` typescript
/** Restricts a query's candidate set before distance/shape tests are applied. */
struct SpatialFilter {
  /** Candidate must own ALL of these tags (§7, hierarchical). Empty = no tag requirement. */
  RequireTags?: GameplayTag[];

  /** Candidate must own NONE of these tags. */
  ExcludeTags?: GameplayTag[];

  /**
   * Affiliation of the candidate relative to the querying GC, resolved by the team model below:
   * Any | Allied | Hostile | Neutral | SelfOnly | ExcludeSelf.
   */
  Affiliation?: Affiliation;

  /** Hard cap on the number of results (0 = unbounded), combined with a query's own ordering. */
  MaxResults?: int;
}

interface SpatialQuery {
  /** Distance between two anchors (or anchor and point), in engine units. */
  Distance(a: SpatialAnchor | Vector3, b: SpatialAnchor | Vector3): float;

  /** Anchors whose position lies within `radius` of `center`, matching `filter`. */
  OverlapSphere(center: Vector3, radius: float, filter: SpatialFilter): SpatialAnchor[];

  /** Anchors within an oriented box, a capsule, or a forward cone (directional shapes use Orientation). */
  OverlapBox(center: Vector3, halfExtents: Vector3, orientation: Quaternion, filter: SpatialFilter): SpatialAnchor[];
  OverlapCapsule(p0: Vector3, p1: Vector3, radius: float, filter: SpatialFilter): SpatialAnchor[];
  OverlapCone(apex: Vector3, direction: Vector3, range: float, halfAngleDeg: float, filter: SpatialFilter): SpatialAnchor[];

  /** Whether `b` is visible from `a` with no occluder between them. Occlusion is engine-defined. */
  LineOfSight(a: Vector3, b: Vector3): boolean;

  /** The `count` nearest anchors to `center` matching `filter`, ordered nearest-first. */
  Nearest(center: Vector3, count: int, filter: SpatialFilter): SpatialAnchor[];
}
```

#### Query semantics (normative)

1.  **Filter, then test.** `SpatialFilter` MUST be applied so only matching anchors are considered. Tag tests use the hierarchical semantics of §7 (a `RequireTags` of `Creature.Undead` matches `Creature.Undead.Skeleton`). `Affiliation` is resolved relative to the querying GC by the team model below.

2.  **Self handling.** A query MUST exclude the querying GC’s own anchor unless `Affiliation` includes self: `Any`, `Allied` and `SelfOnly` do (a GC is allied with itself); `Hostile`, `Neutral` and `ExcludeSelf` do not. `ExcludeSelf` matches every other GC regardless of team and is the appropriate default for area effects.

3.  **Determinism.** For a fixed world state and identical inputs, a query MUST return the same set, and ordered queries (`Nearest`) MUST return a stable order, with ties broken by *creation order*: of two GCs, the one created first comes first. A scene creates its placements in declaration order (§18.3), so among placed instances it is placement order. Creation order is an order, not a name: no GC has a position that anything keeps. Destroying a GC (§4.3) takes it out of the order and changes the relative order of no other. A GC created later comes after every GC that exists then, whatever its identity (§4.2): a placement instantiated late (§18.2), a respawn, an instance of a chunk loaded again (§18.5). On a networked title the order is the authority’s, not the order in which replicas reached a client, and a restored world keeps the order its GCs had at capture (§14.6). This is required for the predicted spatial queries of §17.7.

4.  **Non-spatial GCs** (§17.1) are never returned.

5.  **Cost.** Queries are not free. Their tick cadence is governed by the §10.6 spatial task budgets (gameplay-critical hit/target detection every frame; ambient/aura acquisition every 50–100 ms). Implementations SHOULD answer queries from a spatial partition (§17.6) rather than scanning all GCs.

6.  **Boundary.** The surface of a shape belongs to it. An anchor exactly on the surface of a sphere, a box, a capsule or a cone is returned by the query, and a distance equal to a range is within that range: a target at exactly `maxRange` can be targeted (§17.3), and an anchor on the surface of a region is inside it (§17.4). Like the time resolution of §9.3 rule 7, this rule is exact while a runtime computes in finite precision: content whose outcome depends on an anchor lying exactly on a surface is portable only where the positions and the test are exact in every runtime’s arithmetic.

#### Team model (normative)

`Allied`, `Hostile` and `Neutral` are answered by a *team model*. Every implementation MUST provide the one below as its default, so that data which says `affiliation: Hostile` selects the same targets on every runtime.

1.  **Team.** A GC has at most one `Team`: a non-empty string, compared exactly. It comes from the controller configuration’s `team` (§4.6); a scene placement’s `team` replaces it for that instance (§18.2), and so does a team given by the code that creates a GC outside a scene.

2.  **Relation.** For two different GCs: they are `Allied` when both have a `Team` and the two are equal, `Hostile` when both have a `Team` and the two differ, and `Neutral` when at least one has none. A GC is `Allied` with itself (*Self handling* above).

3.  **Fixed for the GC’s lifetime.** `Team` is part of what a GC is created from, like its `ownedTags`: it is not Attribute or Tag state, no Effect changes it, and it is not saved (§14.2). A restored GC, and the copy of a GC on a client, take it from the same configuration or placement again, and code that created a GC with a team of its own names that team again.

4.  **Replacing the model.** A title whose relations are not a partition into teams (reputation between factions, free-for-all with parties, sides that change during play) MAY install its own team model through the §15.5 seam. Its model answers `Allied`, `Hostile` and `Neutral` in place of the *Relation* rule and MAY ignore `Team`; *Self handling* is unchanged. Data that relies on a replaced model is not portable.

> [!NOTE]
> The remaining subsections build directly on this contract: range and area effects (§17.3) combine `OverlapSphere`/`OverlapCone` with a `maxRange`; zones (§17.4) are standing region queries that apply effects on entry and remove them on exit; perception (§17.5) composes `OverlapSphere` with `LineOfSight`; partitioning (§17.6) is how an engine answers all of the above efficiently; and predicted spatial queries (§17.7) rely on the determinism of semantic rule 3.

### 17.3 Range and Area Application

The two most common spatial needs are expressed directly on the existing pillars via the §17.2 query model: an ability’s **range** and an effect’s **area** application.

#### Targeting range

An ability MAY declare a `maxRange` (schema §8.7). When it targets another GC, the activation is valid only while the target’s anchor is within `maxRange` of the instigator’s anchor (`SpatialQuery.Distance`, §17.2):

- A range-gated activation whose target is out of range MUST fail activation — it does not commit (§8.3). Under prediction the client MAY predict the range check, but the server’s reachability validation (§13.7) is authoritative.

- `maxRange` absent or `0` means the ability is self-targeted or imposes no range gate.

- Range is measured between anchors (§17.1); an instigator or target without an anchor is, by definition, out of range for a range-gated ability.

An ability MAY also declare a `target`, a §17.2 affiliation: a named target must match it (§8.3 Target check), and it is the affiliation of its targeting tasks that write none (§10.8).

#### Area application

By default an application of an effect is made to one GC and applies the effect to that GC (`ApplyGameplayEffectToTarget`, §4.5). An effect MAY instead declare an `area` (schema §9). Every application of such an effect is an *area application*: the GC it is made to gives the place, one §17.2 query runs there, and the effect is applied to every GC the query returns. Those GCs are its *targets*. The GC the application is made to is a target only when the query returns it.

``` typescript
// One query, then one ordinary application per target, in order.
function ApplyAreaEffect(appliedTo: GC, instigator: GC, spec: EffectSpec, area: Area): AreaApplicationResult {
  const notMade: AreaApplicationResult = { Made: false, Targets: [] };
  // The GC made to: until its cleanup is complete. The instigator: until step 2 of its cleanup.
  if (!ExistsOnThisClock(appliedTo) || !NamedAsInstigator(instigator)) return notMade; // rule 1
  const origin = WorldOriginOf(spec) ?? AnchorOf(appliedTo)?.Position;   // rule 3
  if (origin == null) return notMade;
  const facing = area.shape === "Cone" ? FacingOf(instigator) : null;    // §17.1; none without an anchor
  if (area.shape === "Cone" && facing == null) return notMade;
  const radius = Evaluate(area.radius, instigator, appliedTo);           // once, last, rule 2
  if (radius == null || !IsFinite(radius) || radius <= 0) return notMade;
  // `area` carries its filter as flat fields; there is no nested `filter` object.
  const filter: SpatialFilter = {
    RequireTags: area.requireTags,
    ExcludeTags: area.excludeTags,
    Affiliation: area.affiliation ?? "ExcludeSelf",                      // relative to the instigator
  };
  let hits: SpatialAnchor[];
  if (area.shape === "Cone") {
    hits = query.OverlapCone(origin, facing, radius, area.halfAngleDeg, filter);
  } else {
    hits = query.OverlapSphere(origin, radius, filter);
  }
  hits = hits.filter(a => !CleanupHasBegun(a.Owner));                    // rule 4
  hits = SortByDistanceThenCreationOrder(hits, origin);                  // total order, rule 5
  if (area.maxTargets > 0) hits = hits.slice(0, area.maxTargets);
  const targets: { Target: GC; Handle: ActiveEffectHandle }[] = [];
  for (const anchor of hits)                                             // each whole before the next
    targets.push({ Target: anchor.Owner, Handle: ApplyToOne(anchor.Owner, spec, origin) }); // rule 6
  return { Made: true, Targets: targets };
}
```

Normative:

1.  **Made or not made.** An area application is *made* when its origin and its radius are resolved (rules 2 and 3) and its query has run. It is made when the query returns no anchor, and when every one of its targets fails its own application. It is *not made* when it has no instigator (rule 8): an application made with no instigator named is self-applied and has one (§9.9); when the GC it is made to is destroyed, its cleanup complete (§4.3); when its instigator is destroyed or has reached step 2 of its cleanup, which ends every reference to it (§4.3, §9.9); when the instigator and the GC it is made to are not on one clock (§9.1); when it has no origin; when it is a `Cone` whose instigator has no anchor; and when its radius cannot be evaluated or is not finite and greater than zero. The radius is evaluated last: it is not evaluated for an area application that is not made for another reason. A target on another clock than the instigator’s is still a target: its application is not made (§9.1), so it is counted by `maxTargets`, its handle is invalid and it draws no seed. An area application that is not made leaves nothing: it runs no query, makes no application, takes no handle, draws no seed (§9.5 rule 3) and causes no event and no cue.

2.  **One query, one radius.** The target set MUST be resolved by a single query at the moment of the application: an area effect *snapshots* who is in the area then, and anchors entering the shape afterwards are not affected. `area` is read when the effect is applied and at no other time: not at a periodic execution, not when a waiting instance starts (§9.6), not at a restore (§14.4), not when an Avatar changes (§4.3). The query of an area application is not ambient: it runs at the application, on current positions (§17.6). `area.radius` is evaluated once, before the query (§9.4.2). It MAY be `AttributeBased`, so an upgrade or a stat can scale the radius: `source: Source` reads the instigator, and `source: Target` reads the GC the application is made to.

3.  **Origin and direction.** The origin is `EffectContext.WorldOrigin` (§9.9) when the application supplies one (a ground-targeted cast, a projectile impact). Otherwise it is the anchor of the GC the application is made to; for a GC that applies the effect to itself, that is its own anchor. When neither gives a position, the area application is not made. Nothing else stands in for the origin: the anchor of the instigator is the origin only when the application is made to the instigator. A `Cone` points along the facing of the instigator’s anchor (§17.1), whatever the origin; a `Cone` whose instigator has no anchor is not made. `halfAngleDeg` is not read for a `Sphere`.

4.  **Filter and self-inclusion.** `area` carries its filter as the flat fields `requireTags`, `excludeTags` and `affiliation`, which map onto a §17.2 `SpatialFilter`; affiliation is resolved relative to the instigator. The instigator’s own anchor is a candidate only when `affiliation` is `Any`, `Allied` or `SelfOnly`; `ExcludeSelf` (the default), `Hostile` and `Neutral` never include it. The GC the application is made to takes no part beyond rules 1 to 3: it exists and is on the instigator’s clock, it gives the origin when none is supplied, and it is what a `source: Target` radius reads. Unless the query returns it, the effect is not applied to it, its tags are not tested (§9.1) and it holds nothing of the application. When the query returns it, it is a target like any other. A GC whose cleanup has begun (§4.3) is returned to no area application. An area application made to such a GC is made all the same, by rules 1 to 3: it is a query, not an application to that GC. Its anchor gives the origin until step 5 of the cleanup, when it leaves its world (§4.3); with a supplied `WorldOrigin` it needs no anchor. As instigator, such a GC is named until step 2 of its cleanup, which ends every reference to it (§4.3, §9.9): an end handler of step 1 can make an area application to it in its own name and blast around it. From step 2 an area application that names it as instigator is not made (rule 1). One that another GC makes to it is made until step 5 takes its anchor, or with a supplied `WorldOrigin` until its cleanup is complete; after that it is not made, even with a supplied `WorldOrigin`.

5.  **Order and truncation.** The resolved set is ordered by ascending distance from the origin, ties broken by creation order (§17.2 rule 3). `maxTargets`, when greater than `0`, keeps the first `maxTargets` of them. This order is total, so every conforming runtime truncates to the same subset. A target whose application fails is still one of the targets: `maxTargets` counted it, and no other anchor takes its place.

6.  **One application per target.** The effect is applied to each target in that order, each as an application to a single target: with the tests of §9.1, the execution policy (§9.6) and, on a network, the §13.7 checks. Each is made in the name of the area application’s instigator, with its spec: the same Level, the same `SetByCaller` values, the same source ability. The `WorldOrigin` of each is the origin of the area application. Such an application applies the effect to its one target; it does not read `area` again. Each application is complete, with its events dispatched (§9.8 rule 1), before the next begins, and reads its magnitudes at its own turn. One that fails changes nothing on its target (§9.1) and stops no other. On a network the §13.7 checks are made for each target’s application, not for the GC the area application is made to. A predicting client that refuses an `AuthoritativeOnly` effect makes the area application, runs its query, and refuses each target’s application, which has drawn its seed (§9.5 rule 3).

7.  **What is told.** The caller of an area application is given its result by `ApplyGameplayEffectInArea` (§4.5): whether it was made and, when it was, its targets in order, each with the handle its application returned, the invalid handle for one that failed. An area application has no handle of its own: `ApplyGameplayEffectToSelf` and `ApplyGameplayEffectToTarget` return the invalid handle for it, made or not. It has no event and no cue of its own, made or not made: what is observed is what each of its applications does on its target (§9.8, §12.4). Its instigator and the GC it was made to are told nothing else.

8.  **Who makes one.** An area application needs an instigator. A region applies its effects with none (§17.4), so a region’s `appliedEffects` entry that names an effect with an `area` is an authoring error (§18.2). A `cost` and a `cooldown` effect are applied to the owner of their ability, so an ability whose `cost` or `cooldown` effect declares an `area` is an authoring error too (§8.3). A startup effect that declares an `area` is an area application like any other, made by the GC to itself at the point of its initialisation that §4.3 and §18.2 give. Its query returns the GCs that exist at that moment: in a scene, the instances created before it, and itself when the `affiliation` includes it.

9.  Under client-side prediction an area application is predicted only if its query is deterministic (§17.2 rule 3, §17.7); otherwise it defers to server authority.

### 17.4 Zones and Regions

A **zone** (region) is a standing volume in the world that applies Gameplay Effects to the GCs whose anchor is inside it, and removes them on exit. Zones formalise a pattern the specification previously only illustrated — the biome effects of §16.2 (mud/asphalt applied by vehicle position) — as a first-class, query-driven construct.

``` typescript
struct Region {
  /** Region identity: unique among the regions of its loaded scene (§18.5), and the name a snapshot's `regions` uses (§14.2). */
  name: string;

  /** The volume, as a §17.2 shape anchored in the world. */
  shape: "Sphere" | "Box" | "Capsule";
  origin: Vector3;             // sphere / box centre, or the point a capsule's end points are measured from
  radius?: float;              // Sphere and Capsule
  halfExtents?: Vector3;       // Box
  orientation?: Quaternion;    // Box; identity if absent
  p0?: Vector3; p1?: Vector3;  // Capsule end points, as offsets from origin

  /** Which GCs the region acts on: requireTags and excludeTags only; empty = all spatial GCs. */
  filter?: { requireTags?: GameplayTag[]; excludeTags?: GameplayTag[] };

  /** Effects (by name) applied to a GC when its anchor enters the region; removed on exit. */
  appliedEffects?: string[];

  /**
   * Tags held by a GC while its anchor is inside the region. Shorthand for one
   * runtime-generated Infinite effect that grants exactly these tags (§9.7).
   */
  grantedTags?: GameplayTag[];
}
```

A region MUST declare at least one of `appliedEffects` and `grantedTags`.

#### Shape placement (normative)

`origin` is a world position, and it is the only field that places a region: moving a region means changing `origin` and nothing else. Every other shape field is relative to it.

- `Sphere` — occupancy is `OverlapSphere(origin, radius)`.

- `Box` — occupancy is `OverlapBox(origin, halfExtents, orientation)`. An absent `orientation` is the identity. A point is inside a `Box` when the vector from `origin` to it, rotated by the inverse of `orientation`, has on each axis an absolute value of at most the matching `halfExtents` component. `orientation` is a quaternion `[x, y, z, w]` that rotates a vector $`v`$ as $`q v q^{*}`$, whatever the engine’s handedness. A runtime normalises a quaternion that is not of unit length; the zero quaternion is an authoring error. `halfExtents` components are not negative.

- `Capsule` — `p0` and `p1` are offsets from `origin`, not world positions. Occupancy is `OverlapCapsule(origin + p0, origin + p1, radius)`: the anchors within `radius` of the segment between those two points. `origin` need not lie on the segment.

#### Membership semantics (normative)

A region’s occupancy is a standing §17.2 query: the anchors inside `shape` matching `filter`. Since a region is not a GC, an `affiliation` would have nothing to be relative to, and a cap on occupants would make membership depend on who else is inside. A region’s `filter` therefore carries only `requireTags` and `excludeTags`: an `affiliation` or a `maxResults` on it is an authoring error, and the scene schema refuses both.

1.  **Apply on entry, remove on exit.** When a GC’s anchor enters a region, the region MUST apply each of its `appliedEffects` to that GC, in listed order, then the generated effect for `grantedTags`. When the anchor leaves, the region MUST remove exactly the instances it applied to that GC — not other instances of the same effects that an ability or another region applied. Tags follow from the reference-counted container of §7.2: a GC inside two overlapping regions that grant the same tag holds it once per region and keeps it until it leaves both.

    The instance a region applied is the one its application refers to (§9.6). Under `RunInMerge` that is the single merged instance, which another region or an ability may also refer to, and leaving the region removes it for all of them: a GC inside two overlapping regions that list the same `RunInMerge` effect loses the effect when it leaves the first. An effect listed by regions that can overlap, or that an ability also applies, SHOULD keep the default `RunInParallel`, so that each region owns its instance. `grantedTags` are never affected: each region’s generated effect is its own.

    An applied effect that grants an ability (§9.8) follows the same rule: the instance the region applied holds the grant, and leaving the region removes that instance, cancels the ability if it is active and removes the grant. The grant’s level is its entry’s, not the effect’s level of `1`. A GC that steps from one region into another that lists the same effect gets the second instance and its grant before it loses the first (rule 6): it holds the ability throughout, but an activation in progress belongs to the first grant and is cancelled.

2.  **Effects, not direct mutation.** A region changes its occupants only by applying Effects (§3.1). This is the §16.2 pattern: a mud region lists `GE_Biome_Mud`, whose modifiers and granted tags hold while the vehicle is in the mud and end when it drives out. A region does not "trigger" anything else. There is no general rule by which a tag appearing on a GC applies or removes an unrelated Effect: `applicationRequiredTags` is tested once, when something applies the effect (§9.1).

3.  **Application details.** Region-applied effects have no instigator; their `EffectContext.WorldOrigin` is the region’s `origin`, and their level is `1`. Having no instigator, a region cannot make an area application (§17.3 rule 8): an `appliedEffects` entry that names an effect with an `area` is an authoring error, and the scene is not loaded (§18.2). An application that fails (§9.1) is not retried while the GC stays inside; it is attempted again on the next entry. A `HasDuration` effect may expire while its target is still inside and is likewise not re-applied until re-entry. An `Instant` effect is applied once per entry and has nothing to remove on exit. A region-applied instance that expires applies its `expirationEffects` (§9.2) with no instigator, at level `1`. The instances they start are not instances the region applied: an exit does not remove them, and the membership’s `appliedEffects` does not list them.

4.  **Evaluation cadence.** Region membership is re-evaluated on the ambient §10.6 spatial budget (50–100 ms is sufficient for entry/exit). An implementation MAY instead use engine trigger-volume callbacks, provided the observable apply/remove semantics match. Membership is occupancy at evaluation time: a GC that stops matching `filter` while inside is treated as having left. A member that has no anchor is in no occupancy: the next evaluation covers it and it leaves, with the ordinary exit. A region a scene unload removes (§18.3) is not evaluated: each GC still a member of it leaves it as by an exit, in creation order, the detached instances of the scene included.

5.  **An evaluation is one instant.** An evaluation takes place at one instant of the tick-time clock and covers every region, every spatial GC of the world, and every member of a region. A runtime that uses trigger callbacks processes those of one update as one evaluation. Which instants are evaluation instants is the runtime’s choice within the budget, and they are inputs of a run, like the calls a title makes: the rule of §9.3 that a result does not depend on the update step holds for given evaluation instants. The applications and removals of an evaluation are calls made at its instant from outside any ability (§9.3 rules 4 and 6, §10.7 rule 8): they are processed before the waits, periodic executions and expiries due at that instant. An effect a region applies becomes active at the evaluation instant (its $`t_0`$, §9.3). A runtime MUST let its host run an evaluation at the current instant, and MUST be able to run with no evaluation other than those its host requests.

6.  **Several changes at one evaluation.** When one evaluation finds several entries and exits, every entry is processed before any exit. This is the order §9.3 gives the events of one instant: applications, then explicit removals (rules 4 and 6). Entries are processed region by region, in the order the regions are declared (§18.3; composed scenes in load order, §18.5), and within a region GC by GC, in the order the GCs were instantiated. Exits follow in the same order. Each region is evaluated once per evaluation, at its turn in that order: its occupancy at that moment decides who enters it, processed at once, and who leaves it, processed after the entries of every region. Occupancy is not computed again for the exits. On exit, a region removes the instances it applied to that GC in the order it applied them. A GC that steps out of one region into another that grants the same tag therefore holds the tag throughout, and no `OnTagChanged` event reports a loss.

7.  **The filter reads the tags the GC holds.** `requireTags` and `excludeTags` are tested against every tag the GC holds when the region is evaluated, whatever granted it. That includes a tag another region granted earlier in the same evaluation, and a tag granted by a region the GC is leaving in it, since exits come last. When one region’s `filter` names a tag another region grants, the order in which the regions are declared is therefore observable. A region SHOULD NOT name in its own `filter` a tag it grants: its occupants would stop matching once inside.

8.  **Persistence.** Membership is state. It is what the last evaluation found, less the effects that have ended since, and it cannot be found again from the positions at load. A save holds, for each GC, the regions it is a member of and the instances each applied to it (§14.2). The instances a region applied through `appliedEffects` are ordinary effects and are saved as records (§14.3). The `grantedTags` effect is generated and is not saved: a load generates it again for each saved membership. A load evaluates no region and so applies nothing: an effect that expired while its target stayed inside is not applied again, a failed application is not retried, and an execution on application does not run again (rule 3).

> [!NOTE]
> A region is authored world content — the engine typically owns its placement (a trigger volume, a tilemap cell, a nav area). This section defines the *membership → effect* contract; the portable authored representation of regions is the `regions` array of a Scene (§18.3).

### 17.5 Perception and Awareness

Perception composes a range query with line-of-sight: an observer becomes *aware* of a target when the target is within the observer’s sense range AND visible to it. It is the basis of aggro, stealth detection, and AI target acquisition.

``` typescript
struct PerceptionConfig {
  /** Maximum sense range; MAY be AttributeBased (§9.4.2), e.g. reduced while blinded. */
  Range: float;

  /** Forward field-of-view half-angle in degrees; omitted = omnidirectional. */
  FovHalfAngleDeg?: float;

  /** Require unobstructed line-of-sight (§17.2) to sense the target. */
  RequireLineOfSight: boolean;

  /** Which GCs are sensed (§17.2 SpatialFilter) — typically Hostile. */
  Filter: SpatialFilter;
}
```

#### Semantics (normative)

Perception is a §17.2 query from the observer’s anchor:

1.  **Composition.** A target is perceived iff it is returned by `OverlapSphere(observerPos, Range, Filter)` — narrowed to `OverlapCone` when `FovHalfAngleDeg` is set — AND, when `RequireLineOfSight`, `LineOfSight(observerPos, targetPos)` is true.

2.  **Awareness as tags.** Perception state MUST be expressed as tags (or an Effect) on the observer, never as hidden state — e.g. acquiring a target grants `State.Perceiving` / triggers an aggro Effect; losing it removes that Effect. This is the §17.4 zone pattern with the "region" being the observer’s own dynamic sense volume. Which Effect a title applies on acquisition is title logic (§15.5).

3.  **Cadence.** Perception is an ambient acquisition query and MUST honour the §10.6 budget (50–100 ms); it is not a per-frame gameplay-critical query unless a title requires it.

4.  **No implied symmetry.** A perceiving B does not imply B perceives A; each observer evaluates its own `PerceptionConfig`.

5.  **Determinism.** Like all §17.2 queries, perception is deterministic (for §17.7), though it is typically server-authoritative (AI runs on the server).

### 17.6 Spatial Partitioning

§17.2 defines the query contract; this section governs how an implementation answers it at scale. UGAS does not mandate a structure, but it bounds the cost.

#### Requirements

1.  **Sub-linear queries.** An implementation SHOULD answer `OverlapSphere` / `OverlapCone` / `Nearest` in better than O(n) over all GCs — via a spatial partition (uniform or hierarchical grid, BVH, k-d tree) or the host engine’s physics broadphase. A full scan is permitted only for small worlds.

2.  **Budget alignment.** Query cadence MUST respect the §10.6 spatial tick budgets: hit detection and targeting are gameplay-critical (evaluated the frame they are needed); regions (§17.4), auras and perception are ambient (50–100 ms). The partition exists so the ambient set can be re-queried at that cadence without a per-frame full scan.

3.  **Result bounds.** `SpatialFilter.MaxResults` (and `area.maxTargets`, `Nearest.count`) bound worst-case result size; an implementation MUST NOT allocate unboundedly per query (the reference implementation aggregates into reusable buffers, as the §5 attribute kernel does).

4.  **Staleness.** A partition MAY be rebuilt or incrementally updated; between updates an *ambient* query MAY reflect positions up to one ambient tick stale, but a gameplay-critical query MUST use current positions.

#### Non-normative guidance

For most titles a *uniform grid* keyed by `floor(position / cellSize)` (with `cellSize` ≈ the largest common query radius) gives near-O(1) neighbourhood queries and cheap incremental updates — this is what the reference implementation’s optional DOTS backend uses (a parallel spatial hash). Large open worlds benefit from a hierarchical grid or the engine’s broadphase; tile/grid games (§16.4) already *are* a partition — adjacency is a cell-index lookup, not a distance query.

### 17.7 Prediction of Spatial Queries

Client-side prediction (§13.4, §13.8) extends to spatial gameplay only under the determinism guarantee of §17.2 (semantic rule 3). A predicted ability whose activation depends on a spatial query — a range check (§17.3), an area target set (§17.3), a perceived target (§17.5) — MUST resolve that query identically on the predicting client and the authoritative server, or reconcile.

#### Semantics (normative)

1.  **Deterministic inputs.** A predicted query MUST run against state both ends agree on: positions in the recorded query inputs/results in the prediction journal (§13.8.5), including sampled owner and replicated target positions. World/physics positions are NOT part of the GC snapshot (§13.8.3). Replay MUST use the recorded inputs, not resample the current world. Missing/non-replayable inputs disable prediction. Where sampled positions differ across the wire the query may mispredict and MUST reconcile via §13.5 against the server’s authoritative result.

2.  **Stable ordering.** Ordered results (`Nearest`, and any `maxTargets` / `MaxResults` truncation) MUST use the deterministic tie-break of §17.2 rule 3 so client and server select the same subset; an ambiguous order MUST NOT pick different targets on each end.

3.  **Cross-GC targets.** A predicted area or targeted effect hitting GCs the client does not own is speculative / local-visual only, reconciled from the server (§13.8.4) — the client MAY show the blast, but non-owned GCs change only on server confirmation.

4.  **Non-predictable queries.** A query depending on state the client cannot reproduce (server-only perception, hidden actors) MUST be marked non-predictable so the dependent activation aborts to server authority — the same escape hatch as §9.5 (randomised ExecutionCalculations). A query found non-predictable after the activation’s execution starts is a late find (§13.4).

This closes the World & Spatial Model: §17.1–17.2 define anchors and queries; §17.3 range and area; §17.4 zones; §17.5 perception; §17.6 how queries scale; §17.7 how they behave under prediction — the whole pillar resting on the single determinism guarantee of §17.2.
