# Engine conformance scenarios

Scenarios in the [core scenario format](../core/README.md) that need a full runtime:
several Gameplay Controllers, magnitudes read from another controller, ability
activation, scenes with regions and movement. They are series **E** of that format, and they are validated against the
same schema, [`../core/format.schema.json`](../core/format.schema.json).

The reference implementation does not run them. `scripts/run_core_conformance.py`
refuses each one by name, and compares the observations of a runtime that does:

```sh
python scripts/run_core_conformance.py --corpus conformance/engine --results observed.json
```

`observed.json` has the shape described under "Consuming the corpus" in the core
README, with the observations of the `activation` and `active` checks added there.

## Status

The table below lists every scenario: one for each part the format gained, and the
others for rules of order and timing that only show with abilities or with several
controllers. They show how the parts are written, and they are a seed, not a corpus
that covers the specification.

Every expected value is worked out by hand from the sections the scenario cites, as
in the core corpus. Unlike the core corpus, nothing in this repository executes them,
so a value here has been checked by reading only. When a runtime disagrees with one,
open an issue with the scenario id and the observation: either the runtime or the
scenario is wrong, and the specification decides which.

| Scenario | Shows | Spec |
|---|---|---|
| `E01` | Two controllers written inline; an Instant whose magnitude is read from the instigator at each application | §9.4.2 |
| `E02` | A durational modifier that follows the instigator's attribute, beside one with `Snapshot: true` that does not | §5.3, §9.4.2 |
| `E03` | A pack ability activated on one controller: required tags, cost, cooldown, a task that applies an effect | §8.3, §8.4, §10.7 |
| `E04` | Two controllers from one pack configuration, with positions and teams; an ability that waits and then hits the target the activation was given; `Instancing: Single` | §4.5, §8.3, §10.7, §10.8, §17.3 |
| `E05` | A wait is due at its own time, whatever the update step; a call made at the instant a wait is due is processed before it | §8.4, §9.3, §10.7 |
| `E06` | A wait due at the instant of a periodic execution completes before it | §5.2, §9.3, §10.7 |
| `E07` | An execution on one controller precedes an expiry on another at the same instant, whichever was created first | §9.3, §9.4.2 |
| `E08` | Of two hostile targets equally near, an ability without a supplied target hits the one created first | §10.8, §17.2 |
| `E09` | A supplied target exactly at the task's `maxRange` is hit; one just beyond is not | §10.8, §17.2, §17.3 |
| `E10` | Evaluate, then write: a Modifier reads an attribute as it was before its own execution | §9.4.2 |
| `E11` | A queued `RunInSequence` instance takes its `Snapshot` magnitude when it is queued | §9.4.2, §9.6 |
| `E12` | A `RunInMerge` re-application captures a `Snapshot` magnitude again, also from another source | §9.4.2, §9.6 |
| `E13` | An `AttributeBased` `duration` that evaluates to 0 fails the application | §9.1, §9.4.2 |
| `E14` | A queued `RunInSequence` instance evaluates its `duration` when it is queued | §9.4.2, §9.6 |
| `E15` | An application whose live magnitude would close a dependency cycle fails and changes nothing | §9.1, §9.4.2 |
| `E16` | A `RunInMerge` merge that would close a cycle through another controller fails; the instance keeps its source and end time | §9.1, §9.4.2, §9.6 |
| `E17` | Placements are the controllers; `position` is the anchor, `team` the team, and a placement without a `position` is never a target | §17.1, §17.2, §18.2 |
| `E18` | `attributeOverrides` replace Base Values before the configuration's startup effects | §4.3, §18.2 |
| `E19` | An override is a Base Value, not a write: the first write re-clamps it | §5.2, §5.4, §18.2 |
| `E20` | `startupTags` come after the configuration's effects and before `startupEffects`, as a grant of their own | §9.1, §9.7, §18.2 |
| `E21` | `startupEffects` in listed order, at level 1 | §9.4.2, §9.9, §18.2 |
| `E22` | An override on an attribute the controller does not register: the scene is not loaded | §18.2 |
| `E23` | A region applies on entry and removes exactly its own instance on exit; it is evaluated at load | §17.4, §18.3 |
| `E24` | Every entry of an evaluation before any exit, whichever region is declared first | §17.4 |
| `E25` | A filter reads a tag granted earlier in the same evaluation; declaration order is observable | §17.4 |
| `E26` | A filter sees the tag of a region being left; a controller that stops matching has left | §17.4 |
| `E27` | A failed region application is not retried while inside | §9.1, §17.4 |
| `E28` | A region's `HasDuration` effect starts at the evaluation, is not applied again after it expires inside, and is removed on exit | §9.3, §17.4 |
| `E29` | Region effects have no instigator and level 1; an `Instant` one is applied once per entry | §9.4.2, §9.9, §17.4 |
| `E30` | Overlapping regions each apply their own instance and grant their own tag | §7.2, §17.4 |
| `E31` | A `RunInMerge` effect two regions share ends when the first is left | §9.6, §17.4 |
| `E32` | A hierarchical `requireTags`, an `excludeTags`, and matching again | §17.2, §17.4 |
| `E33` | An evaluation precedes the expiry due at its instant | §9.3, §17.4 |
| `E34` | A surface is inside; a box and a capsule are not bounding spheres; capsule end points are offsets | §17.2, §17.4 |
| `E35` | A box follows its `orientation` | §17.2, §17.4 |
| `E36` | The racing pack's `TestTrack` scene as shipped | §17.4, §18.3 |
| `E37` | An ability an effect grants pays its cost and applies its task effects at its entry's `level`, not the effect's level | §9.8 rule 3, §9.9 |
| `E38` | Removing the granting effect cancels the ability in progress before the effect's tags leave: its cleanup runs while they stand, a wait on them never completes, and nothing is refunded | §8.6, §9.8 rule 4, §10.7 |
| `E39` | A wait of a granted ability due at the instant its effect expires completes first | §9.8, §10.7 rule 8 |
| `E40` | A removal of the granting effect at the instant a wait is due comes first and cancels | §9.3 rule 6, §9.8 rule 4, §10.7 rule 8 |
| `E41` | An activation at the instant the granting effect expires commits, then the expiry cancels it | §8.6, §9.8 rule 4, §10.7 rule 8 |
| `E42` | An Input Action attempts its grants in grant order: an effect's grant made before a title grant comes first | §8.1, §11.9 rule 4 |
| `E43` | An ability whose own task removes the effect that grants it is cancelled at that task | §9.8 rule 6 |
| `E44` | Two parallel instances are two grants on one Input Action, and a trigger activates both | §9.6, §9.8 rule 2, §11.9 rule 4 |
| `E45` | At a `RunInSequence` hand-over the ability in progress is cancelled and the next instance grants anew | §9.6, §9.8 rule 2 |
| `E46` | A `RunInMerge` re-application keeps the grant and the ability in progress | §9.6, §9.8 rule 2 |
| `E47` | An entry whose ability the runtime refuses makes no grant; the effect still applies and its other entries grant | §8.3, §9.8 rule 7 |
| `E48` | A region's effect lends an ability at its entry's `level`; leaving cancels it and takes the grant | §9.8, §17.4 |
| `E49` | Activation by name tries the grants of the ability in grant order and stops at the first that activates | §8.1, §8.3 |
| `E50` | `RemoveAbility` on a grant an effect instance holds returns false and changes nothing | §4.5, §9.8 rule 5 |
| `E51` | An Input Action attempts its grants in grant order: a title grant made before an effect's grant comes first | §8.1, §11.9 rule 4 |
| `E52` | Activation by handle runs the grant it names, not the first in grant order, and does not fall back to another grant | §8.1, §8.3 |
| `E53` | A destroyed controller removes its waiting instances, then its running ones; no waiting instance starts, and nothing due later at that instant happens on it | §4.3, §9.3, §9.6 |
| `E54` | A live `Source` magnitude keeps the value its destroyed instigator has once its attempts are cancelled, before its own effects are removed | §4.3, §8.6, §9.4.2, §9.9 |
| `E55` | An activation naming a destroyed target fails the Range check with a `maxRange`, and without one commits, pays and selects nothing | §4.3, §8.3, §10.8, §17.3 |
| `E56` | A destroyed controller reads its Base Values; an application to it or in its name, and an activation on it, are rejected | §4.3, §8.3, §9.1 |
| `E57` | Destroying the first of three equally near targets leaves the others in creation order | §4.3, §10.8, §17.2 |
| `E58` | Instances a destroyed controller instigated on another go on with no instigator, and execute, expire and start on schedule | §4.3, §9.6, §9.9 |
| `E59` | A record whose instigator is another GC and whose live `Source` magnitude has no `sourceLastValues` entry: the load is refused as `content-mismatch` | §9.4.2, §14.3.2, §14.4.1 |
| `E60` | A record whose instigator no longer exists reads its `sourceLastValues` entry, and a key its effect does not read is ignored | §9.4.2, §14.3.2, §14.4.1 |
| `E61` | The document of `E59` given to an advance is refused as `content-mismatch` | §9.4.2, §14.3.2, §14.4.1, §14.5 |
| `E62` | An activation with a `seed` gives each effect its tasks apply a derived seed of its activation stream, in task order; the controller stream gives nothing | §9.5, §9.5.1, §10.7 |
| `E63` | An activation without a `seed` takes a derived seed from its controller's stream at the start of Commit, and its effects descend from it | §8.4, §9.5, §9.5.1 |
| `E64` | An effect an activation applies to another controller takes its seed from the activation stream; that controller's own stream does not move | §9.5, §10.8 |
| `E65` | A save holds no ability in progress: after the restore the ability is not active, the effect it applied goes on with its own stream, and the controller stream was not drawn | §9.5, §14.2, §14.3.6, §14.4 |
| `E66` | A region's application takes its seed from the stream of the controller it is applied to | §9.5, §17.4 |
| `E67` | An attempt whose Commit fails gives back the seed it took: the next application takes the first derived seed | §8.4, §9.1, §9.5 |
| `E68` | The clamps of one Base Value write follow every dependency (a bound, then a live magnitude), whatever the authored order | §5.2, §5.4, §9.4.2 |
| `E69` | A document whose records are each valid and whose live magnitudes together form a cycle is refused as dependency-cycle | §9.4.2, §14.4, §14.4.1 |
| `E70` | A world save holds the clock, every instance in creation order with the anchor it has, each membership, and one order for the running records of all the controllers | §14.3.5, §14.6, §17.1, §17.4, §18.2 |
| `E71` | After a world load a member is still a member: the region's tag is generated again, nothing is applied again, and the exit removes the instance the region applied and no other | §14.2, §14.4, §14.6, §17.4 |
| `E72` | A membership whose applied effect has expired is saved with no instance, and the load does not apply the effect again | §14.2, §14.4, §14.6, §17.4 |
| `E73` | A region's application that failed is not made again by a world load, nor by the evaluation after it, while the controller stays inside | §9.1, §14.4, §14.6, §17.4 |
| `E74` | A record without instigatorGC restores an instance with no instigator: its live Source magnitude reads the target, and a later save writes no instigatorGC again | §9.4.2, §14.3.2, §14.4, §17.4 |
| `E75` | After a world load the executions of one instant run in the order the instances became active, across controllers, not in the order of Instances | §9.3, §9.4.2, §14.3.2, §14.3.5, §14.6 |
| `E76` | A value captured from the source and one captured from the target under the same attribute name are saved by side and restored each to its own magnitude | §9.4.2, §14.3, §14.4, §14.6 |
| `E77` | A world capture computes the state as if every active attempt had been cancelled, for the whole world: a value another controller keeps of the caster is of that state, and the captured world goes on | §8.6, §9.4.2, §14.2, §14.3.2, §14.4, §14.6 |
| `E78` | A world save holds every stream in the snapshot of its holder, and after the load each effect and each controller draws the word it would have drawn | §9.5, §9.5.1, §14.1, §14.3.6, §14.4, §14.6 |
| `E79` | A world load creates its instances: one whose snapshot has no Stream has the controller stream of its Seed with no word drawn, whatever the world drew before | §4.2, §9.5, §9.5.1, §14.3.6, §14.6, §18.6 |
| `E80` | A world save restored later, over a world that went on: the clock is set to Time, the anchors and memberships are the save's, a destroyed instance exists again, and every timer resumes from what it had left | §4.2, §14.3.1, §14.4, §14.6, §17.4, §18.3 |
| `E81` | A world load instantiates no placement the save does not list, creates an entry that is no placement from its Controller and Team, generates the owned and startup tags again, applies no startup effect, and sets the clock to the save's Time | §14.2, §14.4, §14.6, §17.2, §18.2 |
| `E82` | A world load gives each instance the anchor of its entry and none when the entry has no Position: the placement's Position is not read | §14.6, §17.1, §17.4, §18.2 |
| `E83` | When a record of a world save ends in the gap, the advance removes every currentValue of the document, also from a snapshot whose own records did not change | §9.4.2, §14.2, §14.5, §14.6 |
| `E84` | Records of two controllers that start at one instant of the gap rank in the order their predecessors became active, above every record that was running, as the live world ranks them | §9.3, §9.6, §14.3.5, §14.5, §14.6 |
| `E85` | The list of an advanced world save is one list for the document, in the order the instances became active across controllers, each entry with its Owner | §9.3, §14.5, §14.6 |
| `E86` | An advance drops a record that expires in the gap and removes its handle from the membership that names it; the membership stays, and the load does not apply the effect again | §14.5, §14.6, §17.4 |
| `E87` | A world save that lists one instanceId twice is refused as malformed | §14.4.1, §14.6 |
| `E88` | A world save with a snapshot whose ownerActorId is not its instanceId is refused as malformed | §14.4.1, §14.6 |
| `E89` | A world save with a running record that carries no activationOrder is refused as malformed | §14.3.5, §14.4.1, §14.6 |
| `E90` | A world save in which two records of two snapshots share an activationOrder is refused as malformed | §14.3.5, §14.4.1, §14.6 |
| `E91` | A world save whose Time is below 0 is refused as malformed | §14.4.1, §14.6 |
| `E92` | A world save whose own Version the runtime does not read is refused as unsupported-version, whatever the Version of its snapshots | §14.4.1, §14.6 |
| `E93` | A world save that names a scene the data does not have is refused as unknown-reference | §14.4.1, §14.6 |
| `E94` | A world save entry without Controller whose instanceId is no placement of the scene is refused as unknown-reference | §14.4.1, §14.6 |
| `E95` | A world save entry that is no placement and names a controller configuration the data does not have is refused as unknown-reference | §14.4.1, §14.6 |
| `E96` | A world save with a membership of a region that is not a region of its scene is refused as unknown-reference | §14.4.1, §14.6, §17.4 |
| `E97` | A world save whose live magnitudes form a cycle through two controllers is refused as dependency-cycle | §9.4.2, §14.4, §14.4.1, §14.6 |
| `E98` | A currentValue copy that depends on an instance listed later in the save is checked against the whole restored world: the load is accepted | §9.4.2, §14.3.2, §14.4, §14.4.1, §14.6 |
| `E99` | An advance of a world save refuses a snapshot that lacks a Base Value for an Attribute its instance registers, which the advance of a lone snapshot does not check | §14.4.1, §14.5, §14.6 |
| `E100` | A restore of one controller's snapshot into a world that runs ranks its instances after every instance already active there, whatever they were before | §9.3, §14.3.5, §14.4 |
| `E101` | A snapshot of one controller names the other controller that instigated its effect and keeps the value it reads; restored, the instance reads that controller live again | §4.2, §9.4.2, §14.3.2, §14.4 |
| `E102` | An area application orders its targets by distance, cuts at maxTargets, and applies to each in turn; a target that refuses its application stops nothing and the area application is made | §9.1, §17.3 |
| `E103` | An area application whose query returns nobody, or whose one target refuses it, is made | §17.3 |
| `E104` | Each application of an area application is made in the name of its instigator: Affiliation and a `Source: Source` magnitude read the instigator, not the controller applied to | §9.4, §17.2, §17.3 |
| `E105` | Each application of an area application is whole before the next and reads its magnitudes at its own turn | §9.8, §17.3 |
| `E106` | The origin is the anchor of the controller the effect is applied to, or the supplied WorldOrigin, never the instigator's anchor | §9.9, §17.3 |
| `E107` | With no anchor of the controller applied to and no supplied WorldOrigin, the area application is not made; a supplied origin needs no anchor | §17.1, §17.2, §17.3 |
| `E108` | A radius read with `Source: Target` reads the controller the application is made to, once; a radius of 0 is not made | §17.2, §17.3 |
| `E109` | A placement's startup area effect finds the instances created before it, with its own anchor as origin | §17.3, §18.2, §18.3 |
| `E110` | An ability whose Cost or Cooldown effect declares an Area is a grant the runtime refuses | §8.3, §9.8, §17.3 |
| `E111` | A region whose appliedEffects names an effect with an Area is an authoring error: the scene is not loaded | §17.3, §17.4, §18.2 |
| `E112` | A cone points where its instigator's anchor faces, rotated as `q v q*`; a cone whose instigator has no anchor is not made | §17.1, §17.3 |
| `E113` | A task that applies an effect with an Area makes one area application for each controller it selects | §10.8, §17.3 |
| `E114` | Each application of an area application draws one seed from its target's stream before its tests; the area application itself and a cut target draw none | §9.5, §17.3 |
| `E115` | Under an activation's PredictionKey an area application draws its seeds in target order, and one that is not made draws none | §9.5, §10.8, §17.3 |
| `E116` | The controller an area application is made to gives the origin and is not tested: it is a target only when the query returns it | §17.3 |
| `E117` | An unload destroys the instances of the scene's placements in creation order, keeps any other controller, then removes the regions with an exit for each member | §14.6, §17.4, §18.3 |
| `E118` | A world load into a world whose scene was unloaded brings back the scene's regions and the saved instances | §14.4, §14.6, §18.3 |
| `E119` | A `cooldown` whose `duration` reads a curve lasts as long as the curve gives at the level of a grant a `grant` entry made | §8.3, §9.4.2, §9.9 |
| `E120` | An ability the configuration grants at `level` 3 pays its cost at level 3, beside one granted at level 1 | §4.6, §8.3, §9.9 |
| `E121` | An effect a task applies is applied at the level of a grant a `grant` entry made | §9.9, §10.8 |
| `E122` | An effect a task applies to a target removes, by `removeEffectsWithTags`, the matching instance of the target and not the caster's | §9.1, §10.8 |
| `E123` | An ability whose Cost effect lists `removeEffectsWithTags` is a grant the runtime refuses | §8.3, §9.1, §9.8 |
| `E124` | An effect an expiry applies is applied with the expired instance's instigator, and with none once that instigator is destroyed: its `Source` read then reads the target | §4.3, §9.2, §9.4.2, §9.9 |
| `E125` | An ability's `effects` list is its `ApplyEffectToTarget` and `ApplyEffectToOwner` tasks, in listed order | §9.5, §9.5.1, §10.7, §10.8 |
| `E126` | An `AttributeBased` `Multiply` with `postMultiplyAdditive: 1` gives the factor, and follows its backing attribute: Speed 100, then 70 | §5.3, §9.4.1, §9.4.2 |
| `E127` | An ability with `target: Allied` whose `effects` entry has `target: Target` heals its caster when the caster is named | §8.3, §8.7, §10.8, §17.2 |
| `E128` | An ability with `target: Hostile` and no supplied target hits the nearest hostile, past a nearer ally | §8.7, §10.8, §17.2 |
| `E129` | A task that writes its own `affiliation` uses it, not the ability's `target` | §8.7, §10.8, §17.2 |
| `E130` | A named target outside the ability's `target` fails the Target check: no cost, no cooldown | §8.3, §8.4, §17.2 |
| `E131` | `target: SelfOnly` refuses another named target and accepts the owner | §8.3, §8.7, §10.8, §17.2 |
| `E132` | Without `target`, a target task uses `ExcludeSelf` and a named target is not checked | §8.3, §10.8, §17.2 |
| `E133` | A named target that no longer exists fails the Target check, even with `target: Any`: no cost, no cooldown | §8.3, §8.4, §10.8, §17.2 |
| `E134` | A world load given an expected time that is not the save's `time` is refused as clock-mismatch, and changes nothing | §9.3, §14.4.1, §14.6 |
| `E135` | A world load given the save's own `time` as the expected time is accepted | §14.4.1, §14.6 |

`E05`, `E06` and `E28` only tell a runtime apart when the clock is advanced in large
steps as well as small ones. Run them, like the core corpus, at several step sizes.

`E17` to `E36` use a scene. They follow the harness rules under "Scenes, regions and
movement" in the core README: membership is evaluated at load and at each `evaluate`
entry only, and an evaluation comes before the waits, executions and expiries of its
instant. The specification states the rules some of them pin: `E22` that a scene with an
authoring error is not loaded at all (§18.2 rule 11), `E26` that a region's exits are
decided at its turn and not computed again (§17.4 rule 6), `E33` that an evaluation
precedes the expiries of its instant (§17.4 rule 5), and `E35` that a box's
`orientation` is applied as `q v q*` (§17.4, "Shape placement").

`E37` to `E52` write their abilities inline (`world.abilities`), and `E42`, `E44`, `E50`
and `E51` use the `trigger` and `ungrant` entries: see "Ability activation" in the core
README. Beyond what earlier E scenarios need, a runtime's driver adds three things for
them: it builds each inline ability as it would build an ability entity file, refusing
what the runtime must refuse (`E47`); it delivers a `trigger` straight to the controller
as the Action triggering, with no device or buffer in between; and it calls
`RemoveAbility` for an `ungrant`, on the handle of the grant the entry names. The
`grants` check is observed as in series H (`GetGrantedAbilities`, `held_by` mapped from
the holding instance's handle). In a trace, a grant held by an instance no timeline
entry applied (a region's, as in `E48`, or a startup effect's) has `"held_by": null`,
and a grant no instance holds has no `held_by`. With two grants of one ability these scenarios observe
which grant ran through owned tags and costs, never through an `active` check.

`E53` to `E58` destroy a controller with the `destroy` entry: see "Destroying a
controller" in the core README. A runtime's driver adds one thing for them: it calls the
runtime's destruction of the GC for the entry, and afterwards still makes the calls the
scenario names on that id (`apply` as `target` or `source`, `activate`) and reads its
state for the checks, through the runtime's handle on the destroyed GC. The
waiting-then-running order of `E53`'s removals and the cancellation before them show in
a trace only. A request made from inside an operation has no entry, and the grants of a
destroyed controller are seen only through a rejected activation (`E56`): a `grants`
check is written with one controller.

`E62` to `E67` give Seeds with a `seed` per controller and a `seed` on an `activate`
entry: see "Random streams of several controllers and of activations" in the core
README. A runtime's driver adds two things for them: it gives each controller the Seed
its entry or configuration names when it creates it, and it starts an attempt whose
entry has a `seed` with the `PredictionKey` (`Seed`, 0), and one without with no
`PredictionKey`. Each scenario's `comment` gives the chain: which stream gives each
seed, the derived seed, its rolls and the values.

`E59`, `E60` and `E69` load a document written in the scenario into one controller,
`E61` advances one, and `E65` saves one controller. `E70` to `E99` save, load or advance a world
save in a scenario with a scene, and `E100` and `E101` save and restore one controller of several:
see "World saves" in the core README. `E118` saves and loads a world around an unload.

The format also writes an area application (an inline effect's `area`, an `apply`
entry's `origin`, a placement's `rotation` and the `made` outcome of an `application`
check) and the unload of a scene (the `unload` entry), used by `E102` to `E116` and by `E117`
and `E118`: see "An area application" and
"Unloading a scene" in the core README. For an area entry a runtime's driver makes the
call that returns each target's outcome, and reports `made` with the targets in order
or `rejected`. For an `unload` it calls the runtime's unload of the scene; for a world
load after it, a driver whose runtime needs the scene in place loads it first, with no
evaluation of membership, and nothing of that scene load is observed.

`manifest.json` lists every scenario id, and the directory holds exactly those files
plus this README and the manifest.
