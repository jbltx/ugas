# Authoring evals

Tasks that measure whether an agent can author UGAS entities that are valid **and behave
as asked**. An agent gets a prompt, writes entity files, and a script grades the files. No
model judges the result: every check is a schema, a reference lookup or a number.

The goal these tasks serve is an agent working at a low tier. Results are meant to be read
at two of them: a strong model at low effort (the realistic target) and a small model (the
ultimate one).

```sh
python scripts/run_authoring_evals.py          # grade the reference solutions
python scripts/test_authoring_evals.py         # prove wrong answers fail
```

Both need Python with `PyYAML` and `jsonschema`. Neither calls a model.

## What a task is

```
tasks/<id>/
  prompt.md      what the agent is given, word for word
  task.json      id, title, the skill the task is aimed at, the pack name, required entities
  checks/        scenarios the authored files must pass
  reference/     a hand-written solution: reference/ugas/<pack>/entities/*.yaml
```

A prompt describes a mechanic in plain words and numbers, names the entities to create, and
names the output directory, `ugas/<pack>/entities/`. It does not say which fields to use:
choosing `RunInMerge`, a `channel` or an attribute-referenced `max` is the task.

| Task | What it asks for | The decision it tests |
|---|---|---|
| `poison-dot` | Damage over time that stacks | `period` without an execution on application; `RunInParallel` |
| `regen-and-cap` | Regeneration the hero starts with | Startup `startupEffects`; clamping a periodic write |
| `haste-and-chill` | Percentages that add within a kind and multiply across kinds | `Multiply` with a shared `channel` |
| `petrify` | A state that forces a value | `Override` on a durational effect |
| `vigor` | A resource bounded by an attribute a buff raises | `max` naming an attribute |
| `bleed` | Stacks with a cap | `maxInstances` |
| `burn` | A refresh that never stacks | `RunInMerge` |
| `potion-queue` | Applications that wait their turn | `RunInSequence` with `maxInstances` |
| `stun-immunity` | An effect that fails on a tag | `applicationRequiredTags`, `applicationBlockedTags`, a tag the controller always has |
| `fireball` | An ability with a cost and a cooldown | Instant cost, durational cooldown, ability wiring |
| `knight-loadout` | A controller that starts equipped | Owned tags and a startup effect, not baked base values |
| `permanent-upgrade` | A change made for good | `Instant` effects writing the Base Value |
| `arena-brawler` | A whole fighter with two abilities | All of the above in one coherent set |
| `gear-and-blessing` | A flat bonus percentages scale, and one they never scale | `Add` against `AddPost` |
| `freeze-beats-slow` | Two states that force a value, one of which always wins | `Override` with a `priority` |
| `renew` | A heal counted in heals, the first on landing, the last at the end | `executeOnApplication` and a `duration` one period short of the count |
| `ward` | Immunity to a family of effects, and an effect that needs any member of it | A tag test on a parent tag; `applicationBlockedTags` on each debuff |
| `undying` | A lower bound that a buff raises | An attribute the prompt does not name, used as `min` |
| `mage-duel` | A whole duelist with fifteen effects | The six rows above and the first batch in one coherent set |

`arena-brawler` and `mage-duel` are aimed at the `gameplay-creator-assistant` skill; the
others at `ugas-schema-author`.

The last six tasks were added after both target tiers passed every run of the first
thirteen. Their prompts name fewer mechanisms.

## How output is graded

The grader runs five stages on `ugas/<pack>/entities/` in the agent's working directory. A
task passes when all five pass.

| Stage | Passes when |
|---|---|
| `files` | The directory exists, every `.yaml` file parses into mappings, and it holds nothing a pack loader would skip: a `.yml` or `.json` entity file, or a sub-directory. |
| `schema` | Every document validates against the entity schemas of this checkout, and every `$schema` is `https://ugas.jbltx.com/<version>/schemas/<type>.json` with the version being graded, spelled as the site publishes it (`v1.0.0-draft.15`): this checkout's, or the one given with `--ugas-version`. `latest`, a placeholder such as `<VERSION>`, a release that does not exist and the version without its `v` all fail: none of them is a URL the site serves. |
| `references` | Every cross-entity reference resolves, by the rules of `scripts/check_example_references.py`. |
| `entities` | The entities `task.json` lists exist, with the fields it names. |
| `behaviour` | Every scenario under `checks/` passes on the reference implementation. |

A stage that could not run is reported as `not run`, never as passed.

The scenarios are in the [core conformance format](../../conformance/core/README.md). They
load the authored files as a pack, apply a timeline of effects to the task's controller and
assert Current Values, Base Values, tag counts, execution counts, application outcomes and
cost affordability. Their expectations are written by hand from the prompt, never generated.

`task.json` only requires what a scenario cannot observe: that the ability exists and names
its cost and cooldown, or that a controller grants it. How an effect reaches the asked
behaviour is left to the author, so two different correct solutions both pass.

### What these tasks do not measure

A scenario models effects on one controller, so ability task sequences, cues, targeting and
anything behind an engine seam (`executions`, a `CustomCalculation`) are outside the checks.
An ability's tasks are written out in a scenario as the applications they would make.

## Running an agent

Nothing in this repository runs an agent, and no result is recorded here yet. The protocol
the grader expects:

1. Create one empty working directory per task, **outside any checkout of this repository**,
   so the agent cannot read `reference/` or `checks/`.
2. Install the skills as real skills in it: copy `.claude/skills/ugas-schema-author`,
   `.claude/skills/gameplay-creator-assistant` and `.claude/skills/ugas-harness` to
   `<workdir>/.claude/skills/`.
3. Let the agent do what the skills tell it to do. It must be able to reach
   `https://ugas.jbltx.com`, which is how it learns the version to write in `$schema`, and to
   run Python with `PyYAML` and `jsonschema`, which is how it validates its own output.
4. Give the agent the content of `prompt.md` as its only message, at the tier under test.
5. Collect the working directories under one directory, named by task id, and grade:

```sh
python scripts/run_authoring_evals.py --outputs runs/<tier>-<n> --json runs/<tier>-<n>.json
```

`--outputs DIR` reads `DIR/<task id>/ugas/<pack>/entities/`. The JSON report holds, per
task, the failures of each stage and how many scenario expectations passed, so several runs
of a tier can be averaged.

Record the model, the effort level, the UGAS version and what the agent was allowed to do
with every result. A result without them cannot be compared with another.

Step 3 is not a detail. In a first trial the agents could neither reach the site nor run
most of their checks, and no run wrote a correct `$schema`: they wrote `latest`,
`<UGAS_VERSION>`, an invented release, or left the field out. A run made that way measures
the restriction, not the agent.

## The engine layer

These tasks are the authoring layer: they depend only on this repository's prose, schemas
and skills, and they run on the Python reference implementation.

An engine runtime can grade the same output with the same expectations, because `checks/`
is the format its conformance driver already replays: point the driver at the authored
directory as the pack root. That engine layer lives in the engine's repository, not here.
Passing here and failing there then points at the engine.

## Adding a task

1. Write `prompt.md` the way a user would ask, with the numbers and the names.
2. Work the expected values out by hand from the prompt, and write them as scenarios in
   `checks/`. Give each scenario a `comment` with the arithmetic.
3. Write `reference/` and make it pass.
4. Add at least one wrong answer for the task to `WRONG_ANSWERS` in
   `scripts/test_authoring_evals.py`: the solution re-authored the way the task is easy to
   get wrong. The suite fails if a task has none.
