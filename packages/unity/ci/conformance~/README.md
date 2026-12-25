# Spec conformance corpus

The corpus lives at the root of the [UGAS spec repo](https://github.com/jbltx/ugas), two levels above this
package (`<package>/../..`): `conformance/core/`, `conformance/behavior/`, `conformance/engine/`, the schema
corpus (`conformance/valid/`, `conformance/invalid/`), `conformance/normalization/`, the genre packs
(`genres/`), the authoring eval tasks (`evals/authoring/tasks`) and the Python runners that check the
observations (`scripts/run_core_conformance.py`, `scripts/run_behavior_conformance.py`).
`UgasSpec.Version` must match the version in the root `package.json`; `SpecVersionTests` checks this.

When the package is installed on its own (UPM), the corpus is missing and the tests that need it are skipped.

The folder name ends in `~`, so Unity does not import it into the package.

## Running the corpus

```sh
ci/conformance~/run.sh --rel-tol 1e-6 --abs-tol 1e-6
```

It runs the EditMode `Conformance` category headless (`CoreConformanceTests`), which writes
`ci/conformance~/out/observed.json`, then checks it with the spec's
`scripts/run_core_conformance.py --results`. The runners come from the repo root by default, so they always
match the corpus; set `UGAS_SPEC_REPO` to a spec checkout to use its runners instead. They need
`pyyaml` and `jsonschema`: `UGAS_PYTHON`, else the `.venv` of `UGAS_SPEC_REPO` or `~/dev/ugas`, else
`python3`. Quote the runner's summary line in any conformance claim.

- Each scenario runs at three step sizes; a difference between them fails the case.
- `observed.json` holds every scenario, known failures included, so the runner's report is the real status.
- `KnownFailures` in `CoreConformanceTests` lists what fails today and why. It is the single source of
  truth for both the Unity suite and `run.sh`: the runner may fail only on observation mismatches of those
  scenarios. A known failure that starts passing fails the suite until it is removed from the list.
- The tolerance is 1e-6: the runtime stores floats, and the largest float residue on the corpus is
  about 2.4e-8.
- `UGAS_SPEC_DIR=/path/to/ugas` replays another spec checkout instead of the root's.

## Schema corpus

`run.sh` also runs `SchemaCorpusTests`, which imports every document of `conformance/valid` (it must import)
and `conformance/invalid` (it must be refused) with `UgasSpecImporter.BuildAll`. A document of a type the
importer does not build (a scene, a GC snapshot, a world save, an input modifier) is skipped with that reason.
Invalid documents the importer accepts today are listed in `SchemaCorpusTests.KnownGaps`, valid ones it refuses
in `ValidGaps`; an entry that no longer applies fails the test.

## Behaviour corpus

`run.sh` also runs `BehaviorConformanceTests`, which replays `conformance/behavior` (the `rng`, `async`
and `prediction` models) through an `IBehaviorAdapter` per model and writes
`ci/conformance~/out/behavior-observed.json`. It is checked with
`scripts/run_behavior_conformance.py --results`, which compares exactly (no tolerance, except
`state.period.elapsed`) and lists every failing scenario. `run.sh` fails on any failure outside
`BehaviorConformanceTests.KnownFailures`, or if Unity fails.

## Engine evals

`UGAS_EVALS=1 ci/conformance~/run.sh` also runs the EditMode `EngineEvals` category: the engine layer of
the spec's [authoring evals](https://github.com/jbltx/ugas/tree/main/evals/authoring). For each task,
every entity file of its pack goes through the importer (`UgasSpecImporter.BuildAll`, the conversion
`OnImportAsset` runs), then each `checks/` scenario is replayed with the core driver, the pack as pack root.
The AssetDatabase is not used: this CI project sits inside the package, so an asset import loops on the
project's own files.

- Default input is each task's `reference/`; all of them must pass.
- `UGAS_EVAL_RUNS=<dir>` replays an agent run instead, laid out as `<dir>/<task id>/ugas/<pack>/entities`.
  Tasks the run does not hold are skipped.
- `UGAS_EVAL_OUT` (default `out/engine-evals.json`) gets a report with the keys of
  `run_authoring_evals.py --json`. Its stages are `import` (the importer rejected a file, or the pack
  is missing) and `behaviour` (a check did not match, or could not be evaluated); `behaviour` is null
  when it did not run.

A task that passes the spec's Python runner and fails here points at the engine.

## Engine scenarios

`run.sh` also runs the EditMode `EngineConformance` category: series E of the core format (several
controllers, an inline `AttributeBased` magnitude, pack ability activation), under
`conformance/engine` at the root. Each scenario runs with landing steps, small fixed steps (0.1) and one large
jump, which must observe the same. `UGAS_ENGINE_CORPUS=<spec>/conformance/engine` replays another corpus;
its packs are read from `<corpus>/../../genres`. The observations (`UGAS_ENGINE_OUT`, default
`out/engine-observed.json`) are checked with `run_core_conformance.py --results`, from the same runners as
core and behaviour: `UGAS_SPEC_REPO` when set, else the root's. The one exception is a custom
`UGAS_ENGINE_CORPUS` without `UGAS_SPEC_REPO`: it is checked with `<corpus>/../../scripts` when that exists.
`UGAS_RUNNERS_ONLY=1 run.sh` prints the chosen runners and exits. Scenarios the runtime cannot pass yet
are in `EngineConformanceTests.KnownFailures`.

The driver installs the README's team model and positions as far as the runtime allows: every
controller with a `position` is registered in one `SimpleSpatialProvider`, but `UgasController` has no
team-model seam and `TryActivateAbility` takes no target, so `team` and an activation's `target` have
nowhere to go.
