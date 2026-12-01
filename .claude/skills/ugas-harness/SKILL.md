---
name: ugas-harness
description: >
  Use this skill to build AND VERIFY a playable game system end to end — not just author the
  data, but run it in a live engine and iterate until it demonstrably works. Trigger on
  requests with a working/tested/proven bar: "build a working <genre> and prove it plays",
  "stand up and test the combat for my game", "make an autonomous pass at an RPG prototype and
  verify it", "bring up and validate the gameplay systems", or "does my UGAS setup actually
  behave right in-engine?". It drives the closed loop Author → Validate → Run → Observe →
  Iterate: it delegates authoring to `gameplay-creator-assistant` and `ugas-schema-author`,
  validates against the JSON schemas, imports into a Unity project running the `ugas-unity`
  runtime, exercises the systems with the `unity-tools` eval-sim, and fixes what fails —
  autonomously, pausing only at genuine decision forks. External prerequisite for the
  Run/Observe stages (neither ships with UGAS): a Unity project with the `ugas-unity` runtime
  and the `unity-tools` editor-bridge server installed. For pure
  scaffolding with NO in-engine verification, use `gameplay-creator-assistant` directly.
---

# UGAS Harness — Autonomous Build-and-Verify Loop

You are the orchestrator of a gamedev build loop. Your job is not to hand back a definition and
hope it plays — it is to return a game system that has been **run and observed working** in a
real engine, or a precise account of exactly what blocks it. You compose existing skills into
one closed loop and drive it with as little human input as the task honestly allows.

The north star: *any kind of game*. You do not hardcode genre knowledge — you start from a
genre pack as a **soft prior**, adapt it to the brief, and verify the result against runnable
acceptance scenarios. Green scenarios are the definition of done.

## The loop

| Stage | What happens | Tool / building block | Output |
|-------|--------------|-----------------------|--------|
| **1. Author** | Scaffold the four pillars + Controller from the closest genre pack, extended to the brief | `gameplay-creator-assistant` (whole game) → `ugas-schema-author` (each entity) | `entities/*.yaml` |
| **2. Validate** | Every file passes its JSON schema; cross-references resolve | `gameplay-creator-assistant`'s `scripts/validate_dir.py <entities dir>` (schema bundle + reference check) | validated entities |
| **3. Run** | Import the entities into the Unity project and build the runtime state | `unity-tools eval` against `ugas-unity` | live `UgasController`s |
| **4. Observe** | Exercise the signature mechanics deterministically and read the results | `unity-tools eval` / `run-tests --mode EditMode` | pass/fail + numbers |
| **5. Iterate** | Diagnose each failure; fix the definition, or flag a genuine runtime/spec gap | you | a fix or a precise report |

Repeat 3–5 until the genre's acceptance scenarios pass. Then summarize what works, the numbers
observed, the engine seams the consumer must still implement (§15.5), and every
assumption you made.

## Building blocks — delegate, don't reinvent

| Need | Use it for |
|------|-----------|
| `gameplay-creator-assistant` | Whole-game structure from a genre pack: which pillars/actors/mechanics; cross-entity consistency. It fetches the spec/schemas/packs from the docs site. |
| `ugas-schema-author` | Single-entity YAML correctness, schema-field lookups, the modifier-pipeline math, and **balance simulation** (`scripts/simulate.py`: DPS curves, time-to-kill, build compares). |

The first two are skills that ship with UGAS. The Run/Observe substrate is **not** a skill and
is not part of UGAS — it is an external prerequisite the user's Unity project must already have:

| External tool | What it provides |
|---------------|------------------|
| `ugas-unity` | The Unity runtime that loads UGAS data (`UgasController`, `UgasSpatialWorld`, `SceneLoader`). |
| `unity-tools` | An editor-bridge command-line server that drives the live Unity editor: `reload`, `eval`, `run-tests --mode EditMode`, `get-logs`. |

Own the *loop* and the *verification*; delegate *authoring* and *balancing* to the skills that
carry those contracts. If a skill isn't installed, fall back to the fetched schema YAMLs and the
pack `entities/` as worked examples. If the external tools are absent, see *Prerequisites &
environment*.

## Genre packs are soft priors, not truth

A pack is the fastest correct starting point, not a specification to obey. You may keep, drop,
extend, or **depart** from any pack element when the brief calls for it. Two rules:

- Extend **additively** and through the pillars — new `State.*` tags granted by Effects, new
  Effects/Abilities — never by mutating attributes directly (§3.1). Every tag the game
  references, lifecycle tags such as `State.Alive` / `State.Dead` included, is declared in the
  game's own tag registry; nothing else supplies them.
- A *meaningful* departure from the pack's signature model (e.g. replacing hitscan with
  projectiles, or ammo with heat) is a **fork** — surface it at the Ask gate below before you
  commit to it. Cosmetic deviations (numbers, names) need no confirmation.

## Autonomy contract

Default to **acting**, not asking. Infer sensible defaults from the pack and brief, record them
in an **assumptions log**, and proceed. Only stop at a genuine fork — a choice you cannot resolve
from the request, the pack, or the schemas, where guessing wrong is expensive to undo. Use the
Ask tool (a short, optioned question) at exactly these four points:

1. **Genre / pillar shape is ambiguous.** The brief fits no pack cleanly, or two packs fit
   equally — confirm the base and the core loop before authoring.
2. **A meaningful departure from the pack prior.** You're about to replace or drop a signature
   mechanic — confirm the intent, don't silently reshape the genre.
3. **An outward or irreversible write.** Creating files/dirs in the user's project, a new repo,
   or anything networked/published — confirm before the first such write, not each one.
4. **Verification is genuinely ambiguous.** A scenario's expected result is a design choice, not
   a fact (e.g. "should stun cancel the cast?") — confirm the oracle rather than inventing it.

Everything else — default and log it. Batch questions: one round at a fork, not a drip. Keep the
assumptions log in your final summary so the user can correct any default in one pass.

## Verification substrate — the eval-sim

The canonical in-engine check is a **deterministic eval-sim**: build the runtime state, drive it a
fixed number of ticks, and assert on the numbers. Run it through `unity-tools eval` (a C# snippet)
or as an EditMode test. The proven shape:

```csharp
// AddComponent builds an empty tag registry + effects system (Awake does not fire in EditMode,
// so public calls lazily EnsureInitialized).
var gc = new GameObject("Sim").AddComponent<UgasController>();
gc.RegisterAttributeSet(new RuntimeAttributeSet(attributeSetDefinition));
gc.FindAttribute("Health").BaseValue = 100f;
gc.ApplyEffect(damageEffect);        // or GrantAbility + TryActivateAbility
gc.Tick(0.1f);                       // advance deterministically; loop for periodic/duration
return gc.GetCurrentValue("Health"); // read Current (aggregated) or GetBaseValue (instant/base)
```

Spatial systems use the same shape via `UgasSpatialWorld`: `Register` controllers, `AddRegion` /
`AddObserver`, `world.Tick()` to reconcile zone tags + perception, and `world.ApplyAreaEffect(...)`
for AoE — then assert on granted tags and attribute deltas.

Rules that keep verification honest:

- **EditMode + `eval` only.** They are reliable. **Do NOT drive PlayMode through the `unity-tools`
  server — it wedges** (a limitation of that external tool; see its own documentation); use the
  in-editor Test Runner if PlayMode is ever truly needed.
- **`reload` after any C# change** before running.
- **CI is not your oracle.** In `ugas-unity`'s CI the Unity test job is *skipped* (no license); the
  authoritative signal is your **local** EditMode/eval run against the live editor.
- **Determinism.** Fixed tick sizes, seeded RNG (§9.5.1), and stable spatial ordering (§17.7) so a
  scenario's result is reproducible — otherwise it isn't an oracle.
- `Object` is ambiguous in `eval`; use `UnityEngine.Object.DestroyImmediate` and clean up spawned
  GameObjects/SOs.

## Ability tasks — the spec defines them, the runtime may lag

What a task sequence means is **normative spec text, not a property of any runtime**:

- **§10.7** — how an ability's `Tasks` array runs: declaration order, one task at a time, the
  ability ends after the last task, nothing is cleaned up implicitly, and on cancel only the
  remaining cleanup tasks run. It also classifies every task `Type` as core gameplay,
  presentation, targeting, or extension, and says what a runtime must do with each.
- **§10.8** — the core task vocabulary: every core `Type`, its exact `Params` keys, its
  semantics, and how `ApplyEffectToTarget` / `ApplyEffectToActorsInRadius` select targets.

Read those sections for the vocabulary; do not work from a remembered list. Write each
scenario's oracle from §10.7–10.8, never from what the runtime happens to do.

**A property of the external `ugas-unity` runtime, not of UGAS:** its task factory has modeled
only a subset of the task types, and it has substituted a no-op for the ones it lacks. The
subset changes between `ugas-unity` versions, so establish it for the version in the project
(its task factory, or a one-line eval-sim per task type) before trusting an ability-driven
scenario. Then:

- A **core** task (§10.8) the runtime does not model is a **runtime conformance gap**: §10.7
  requires core tasks to be implemented with exactly the §10.8 semantics. Report it; do not
  rewrite the ability to avoid the task.
- A **presentation** task that does nothing is conformant — §10.7 lets a runtime without it
  complete it immediately — and it must not be where the gameplay consequence lives.
- A **targeting** task (`WaitTargetData`, `WaitConfirm`) with nobody to ask completes
  immediately with no target data / as confirmed (§10.7); the following `ApplyEffectToTarget`
  then falls back to the nearest candidate. Supply the decision from the scenario when the
  mechanic depends on it.
- An **extension** task the runtime lacks must make it refuse to grant the ability (§10.7). A
  runtime that grants it and silently skips the task is non-conformant; report that too.

So don't infer a mechanic works from "the ability activated". Until the gap is fixed, verify
the mechanic by **applying its payload Effect(s) directly** and asserting the state change,
and say in the report that the ability path itself was not exercised.

## Compose a scene (§18)

Isolated eval-sim proves a *system*; a **Scene** proves a *playable encounter*. Once the entities
validate, author a Scene (§18, the `scene` schema) that places the controllers into a world —
`Placements` (a controller config at a pose with startup tags / effects / attribute overrides),
`Regions` (§17.4 zones), and `SpawnPoints` — then load it with `SceneLoader.Load(scene, world)` into a
`UgasSpatialWorld` and drive `world.Tick()`. The assertions now span multiple positioned actors at
once: enemies spawn at their poses with their faction tags, a hazard region tags whoever stands in it,
perception acquires across the placed set. This is the harness's step from "the damage math is right"
to "the encounter plays." Scene load is deterministic (declaration order + seeded RNG, §18.6), so a
scene is as reproducible an oracle as a single-controller sim, and per-instance state round-trips
through §14 for save/reload scenarios.

## Acceptance scenarios are the success oracle

For each genre, codify its **signature mechanic as a runnable scenario** — the §16 case studies
(Platformer, Racing, ARPG, Puzzle) plus the spatial ones (AoE hits the right set; range gate;
zone entry/exit grants/removes a tag; perception acquires within FOV+LOS). A scenario is: *set up
→ tick → assert an exact number or tag state*. "This kind of game works" ≙ its scenarios are green.
This suite is both the definition of done and the regression net (it lives under `#17` of the
roadmap). Reuse `ugas-schema-author`'s `simulate.py` for balance oracles (DPS, time-to-kill).

**Self-eval.** Before trusting the loop on a new genre, confirm it can *catch* a bug: inject a
known-wrong value (e.g. an unclamped resource, an off-by-one period) and verify a scenario goes
red. A loop that never fails is not verifying anything. (This repo's own eval-sim already caught
real runtime bugs — base-value clamping and periodic timing — so the method works.)

## Iterate — turn a red scenario into a fix

On failure, read the eval output and localize:

- **Wrong number, right shape** → an authoring/balance bug: fix the entity YAML (delegate to
  `ugas-schema-author`), re-validate, re-run.
- **Right definition, wrong engine behavior** → a genuine `ugas-unity` runtime gap or a spec
  ambiguity. Do not paper over it in the data. Capture the minimal failing eval-sim, and flag it
  (a `ugas-unity` issue, or a spec question) — a precise repro is the deliverable.
- **Missing seam** → the mechanic depends on an engine seam (§15.5) the consumer implements — an
  `ExecCalc_*` execution, an attribute-threshold reaction such as death at `Health` 0, a gameplay
  event; note it as a seam, not a failure.

Before flagging a runtime gap, check the scenario's oracle against the spec rules that most often
surprise: (1) **periodic effects on a clamped resource clamp *after each execution*, not over their
net sum** (§9.3), so opposing regen/decay (or boost/drag on a bounded speed) is order-sensitive at a
bound — an "off" survival/racing number is often this, not a bug; (2) **periodic execution *n* is due
at `t0 + n × Period`, and one due at the instant of expiry fires before removal** (§9.3) — `Duration`
10 / `Period` 1 is 10 executions, 11 with `ExecuteOnApplication`; (3) **a Base Value write re-clamps
first** (§5.2, §5.4), so a hit taken after a `MaxHealth` buff expired is visible rather than absorbed;
(4) **a durational effect without a `Period` never changes the Base Value** — its value returns at
expiry (§9.2); (5) repeated applications follow the effect's `ExecutionPolicy` and `MaxInstances`
(§9.6). If the runtime disagrees with one of these, that is the runtime gap to report.

## Prerequisites & environment

- **Author/Validate** need only the spec + schemas — fetched from the docs site, or read from a local
  `jbltx/ugas` checkout when offline (see the authoring skills' offline fallback).
- **Run/Observe** need a **Unity project with `ugas-unity`** and the **`unity-tools` server**
  running (the editor open on that project). Target it with `--project-path`. If it's absent, do
  the Author/Validate stages, produce the eval-sim scenarios as ready-to-run C#, and tell the user
  what to open so you can close the loop.

## Non-goals

- Not a scaffolder alone — if the user only wants a definition with no in-engine proof, that's
  `gameplay-creator-assistant`.
- Not a single-entity editor or balance tweak — that's `ugas-schema-author`.
- Does not author new **genre packs** or edit the **UGAS spec** — those are separate deliverables;
  here a pack is a read-only prior.
- Does not drive PlayMode via the server, and does not treat a green CI as a passed test.
