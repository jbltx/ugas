# Behavioral conformance

These fixtures exercise the normative prediction (§13.8), deterministic RNG (§9.5.1), and
asynchronous activation (§8.8) contracts. `format.schema.json` defines version 1 of the
fixture format; this file defines what each operation and observation means.

## Files

| File | Purpose |
|---|---|
| `<ID>.json` | One scenario. The `id` inside equals the file name without `.json`. |
| `scenarios.txt` | The pinned scenario list: one file name per line, sorted; `#` starts a comment. |
| `format.schema.json` | Draft-07 schema for a scenario. |

The runner fails when a listed scenario is missing, when the directory holds any file or
directory that is not listed (so a scenario saved as `.jsn` or `.json.bak` is not silently
skipped), and when `scenarios.txt` itself is absent. Add a scenario by adding its file and its
line. Series prefixes: `A` asynchronous activation, `N` network prediction, `R` RNG.

A series can be adopted alone, with one exception: the `R4` fixtures use the `prediction`
model, so a runtime finishes series R only once it implements that model.
`R4-authority-fallback` and `R4-late-nonpredictable` show the two fallbacks of §9.5 rule 4
(prediction declined, prediction unwound) and that neither leaves a draw.
`R4-late-nonpredictable-keeps-other-speculation` shows that the unwind of one request keeps the
speculation of another, which is replayed after an update, while the unwound request is never
replayed and never sent twice (§13.4).
`R4-invalid-seed-text` and `R4-invalid-seed-range` show §13.4: a seed that is not an unsigned
64-bit integer declines prediction, whether or not the request draws.
`R4-replay-restores-stream` and `R4-streams-per-seed-and-sub` show §9.5 rule 3: a predicted
node draws from the stream of its Seed and Sub, and replay draws the same words again.
`R7-*` show the derived seed of §9.5.1: two raw words, high then low, both counted as draws of
the parent. `R8-*` use the `prediction` model too and show §9.5 rule 3 and §13.8.6: a periodic
instance holds its own effect stream, State carries its position on the instance and carries no
controller stream, installing State moves that stream to the authority's position and no other
stream, and a stream State leaves out is not drawn.

## Fixture format

A fixture has `version`, `id`, `description`, `model`, optional `initial` settings, and
ordered `steps`. A step invokes one operation (`op`) with `args`, then compares the
observation taken after it.

- `expect` names the observation fields to compare. Fields it omits are unconstrained. Only
  the observation fields listed below for the fixture's model are allowed, and `expect` may
  not be empty.
- `error` is the exact error the step must fail with. A step without `error` must succeed.
  `error` is never written inside `expect`; a fixture that does so is rejected. A failed step
  is still observed, so `expect` beside `error` states what the failure left behind.
- The final step of every fixture must carry an `expect`.
- Unknown operations, arguments, observation fields, fixture versions, duplicate JSON object
  keys, and non-finite numbers are rejected.

### Comparison rules

- **Numbers** compare by value across JSON spellings: `1`, `1.0` and `1e0` are equal. A float
  expectation such as `0.6303101778030396` is the exact binary64 value of the result and is
  compared exactly. One field is the exception: `state.period.elapsed` (model `prediction`) is
  the only observation derived from elapsed time, and a runtime that keeps time in seconds
  reports it with binary residue (`5.000000000000001`). It is equal when it differs by at most
  `1e-9` absolutely or `1e-9` relatively, whichever is larger, as in the core corpus. With
  `--results`, `--rel-tol` and `--abs-tol` loosen that one field's tolerance (never below
  `1e-9`) for a runtime that computes in single precision. `state.period.count`, Mana and every
  other number stay exact; `NextFloat` results are multiples of 2^-24, so they survive a
  binary32 round trip.
- **Booleans** are never numbers: `true` does not equal `1`, at any nesting depth.
- **Objects** compare by key set and value; key order is irrelevant. This applies to `state`,
  `state.period` and `terminal`.
- **Arrays** compare element by element, in order and length. Each array field has a defined
  order, given in the observation tables below, so an adapter must emit that order.
  "Ascending" means numeric order for numbers and Unicode code point order for strings, with
  no case folding and no locale: `"10"` precedes `"2"`, and `"B"` precedes `"a"`. `Base:Sub`
  labels are the one exception: they ascend by Base, then by Sub, as numbers, so `2:0`
  precedes `10:0`.
- 64-bit RNG values are **strings** of unsigned decimal digits without leading zeros, never
  JSON numbers.

### Request identity

A request repeated under a known identity (an attempt `id`, a prediction `base`) is a
retransmission when it has the same payload, and an error otherwise. Payloads are compared
after defaults are applied: an omitted argument or optional node field equals the same one
written with its default value. So `start(A)` and `start(A, timeout: 5000)` are one request
under the default timeout, and a node with `authority_only: false` equals one without it.
Values then compare by the rules above.

### Integer inputs

Integer-valued inputs may use integer, decimal, or exponent notation (for example `55`,
`55.0`, or `5.5e1`). After schema validation, the reference runner normalizes integer-valued
numeric inputs recursively before model execution, so RNG streams, parent indices, identity
labels, and traces are independent of number spelling. Fractional values, booleans, strings,
and nulls retain their meaning.

## Running

Run from a source checkout with Python and `jsonschema` installed:

```sh
python scripts/run_behavior_conformance.py
python scripts/test_behavior_conformance.py
python scripts/run_behavior_conformance.py --corpus packages/spec/build/conformance/behavior
```

The reference models in `scripts/behavior_model.py` are a small executable interpretation
of the observable contracts, not an engine runtime. Fixtures contain fixed expectations;
the runner never writes or regenerates them. The Seed 42/Sub 54 raw RNG vector is the
PCG reference sequence; the other RNG vectors and every `state` value were cross-checked
with independent JavaScript BigInt arithmetic.

## Adapter mapping

An engine adapter runs every fixture operation in order and records a JSON object after
each step, including `error: null` on success and the error string on failure. Export the
observations as `{fixture_id: [observation_after_step_1, ...]}` and verify them with:

```sh
python scripts/run_behavior_conformance.py --results adapter-results.json
```

The result set must contain exactly the corpus's IDs, with an observation array containing
one object per step. Null results are invalid and never select reference execution.

A failing scenario does not stop the run. The runner prints one `FAIL` line per failing
scenario, with its first failing step, then how many scenarios passed, and exits with
status 1. A missing result, or a result for an ID the corpus does not hold, is one failure
each. Only input the runner cannot read at all stops it: a broken manifest or fixture, or
results that are not a JSON object.

The step errors listed for each model are the only ones an adapter reproduces. Invalid
`initial` settings and unknown operations are fixture errors, not step errors: the schema or
the reference model rejects them before any step runs, no scenario relies on them, and an
adapter need not reproduce them.
Map error codes to the fixture's strings at the adapter boundary. Additional observation
fields are allowed. A missing field that the fixture checks is a failure.

## Model `rng` (§9.5.1)

`initial`: `seed` (decimal string, default `"42"`), `sub` (0–65534, default 54).

| Operation | Arguments (default) | Meaning |
|---|---|---|
| `next` | `kind` (`raw`), `minimum` (0), `maximum` (1) | Draw one value and append it to `output`. `raw` is the unsigned 32-bit word, `float` is `NextFloat()`, `int` is `NextInt(minimum, maximum)` with an exclusive maximum. The bounds are read only for `int`. |
| `save` | `name` | Checkpoint the generator state and draw cursor under `name`. |
| `restore` | `name` | Restore that checkpoint. `output` is an observation log and is not rewound. |
| `derive` | none | Take a derived seed (§9.5.1): draw two raw words, `high` then `low`, and append `high × 2^32 + low` to `derived`. Both words count in `draws`; neither is appended to `output`. |
| `observe` | none | No operation; lets a step assert the current observation. |

| Observation | Type and order | Meaning |
|---|---|---|
| `output` | array, draw order | Every value produced so far. |
| `draws` | integer | Raw words consumed at the current cursor, including rejected integer candidates, excluding the two initialization steps. |
| `state` | decimal string | The 64-bit generator state. |
| `increment` | decimal string | The stream increment, `(sub << 1) \| 1`. |
| `derived` | array of decimal strings, draw order | Every derived seed taken so far. `restore` does not truncate it. |

Errors: `invalid integer range` (bounds outside −2^31 ≤ minimum < maximum ≤ 2^31; nothing is
drawn), `unknown RNG checkpoint`, `RNG work budget exhausted` (the reference budget is 128
raw words per integer call; it fails instead of producing a biased value).

## Model `async` (§8.8)

One GC with a Mana pool and any number of named single-instance abilities.
`initial`: `mana` (100), `default_timeout` (5000 ms, must be positive), `max_requests` (64).

The model takes `cost` as an argument of the request. In UGAS data a cost belongs to the
ability, as its `Cost` effect (§8.5). An adapter over a data-driven runtime may therefore
map each (ability, cost) pair to an ability of its own, provided the abilities of one name
share their cooldown. No fixture starts an ability at one cost while an attempt of that
name at another cost is pending, so the pending conflict between two such abilities is never
observed; the runner's tests keep that true.

| Operation | Arguments (default) | Meaning |
|---|---|---|
| `start` | `id`, `ability` (`"Spell"`), `cost` (10), `timeout` (`default_timeout`) | Submit an activation request with attempt ID `id`. Synchronous checks run first: an ungranted or blocked owner, an unaffordable cost, a cooldown on the ability, or another pending or active attempt on it rejects the attempt at once. Otherwise it becomes pending with a deadline of now + `timeout`. Repeating a known `id` with the same payload is a retransmission and does nothing, whatever became of the attempt, including one rejected at start; with a different payload it is an error. |
| `resolve` | `id`, `ok` (true) | Deliver the validation result. Ignored unless that attempt is pending. Commits only when `ok`, before the deadline, and every requirement still holds; otherwise the attempt is rejected. |
| `cancel` | `id` | Cancel a pending attempt, or end an active one (its cost and cooldown stay). Ignored for unknown or ended attempts. |
| `advance` | `milliseconds`, `fire_timers` (true) | Advance the monotonic clock, then reject every pending attempt whose deadline is reached. With `fire_timers: false` the clock moves but timeout callbacks are not dispatched yet. |
| `change` | `mana`, `blocked`, `granted`, `commit_fails` | Change only the named requirements. `granted: false` retires every attempt. While `commit_fails` is true every commit transaction fails. |
| `observe` | none | No operation. |

| Observation | Type and order | Meaning |
|---|---|---|
| `mana` | number | Current Mana. |
| `now` | number | Monotonic milliseconds since the start. |
| `commits` | array, commit order | Attempt IDs that committed. |
| `pending` | array, ascending | Pending attempt IDs. |
| `active` | array, ascending | Committed attempts whose activation has not ended. |
| `terminal` | object | The outcome of each request, per attempt ID: `Accepted`, `Rejected` or `Cancelled`. An accepted attempt stays `Accepted` after its activation ends. |
| `cooldowns` | array, ascending | Abilities on cooldown. Cooldowns do not expire in this model, so an adapter maps them to a cooldown with no duration, not a timed one. |
| `tags` | array, ascending | Attempt IDs whose activation-owned tags are held. |
| `trace` | array, event order | See below. |

Trace entries, each suffixed with the attempt ID: `pending:` (entered PendingConfirmation),
`rejected:` (failed at start, by result, by recheck, by commit failure or by deadline),
`accepted:` (committed), `cancelled:` (cancelled or retired while pending), `ended:` (an
active attempt ended by cancellation or ungrant).

When one step ends several attempts, the order of their entries is defined:

- An `advance` that reaches several deadlines delivers the timeouts in deadline order, and in
  start order for equal deadlines. The trace is then the same however the elapsed time was
  split into calls.
- `granted: false` retires the attempts in the order they were started, which is attempt
  order (§8.6), not the order they committed: `A4-ungrant-retires-in-start-order-not-commit-order`
  commits B before A and still ends A first. The same order holds when a GC is destroyed
  (§4.3 step 1).

`max_requests` bounds the attempt IDs the GC knows. The model has no operation that retires
an identity, so every `start` with a new ID counts for the rest of the fixture, whatever its
outcome: an attempt rejected at start and one whose activation ended still hold their
identity, which is what lets a retransmission be recognized. A retransmission adds nothing.

Errors: `request identity reused with different payload`, `request budget exhausted`,
`invalid timeout`, `time cannot move backwards`.

## Model `prediction` (§13.4, §13.5, §13.8)

The owning client of one GC in one connection epoch. `initial`: `mana` (100), `max_millis`
(250), `max_frames` (16), `max_actions` (8), `max_requests` (64), `epoch` (1), `owner`
(`"player"`), `period_ms` (0, no periodic effect), `tick_mana` (0), `tick_draws` (0 to 16,
default 0; requires `period_ms`), `tick_seed` (decimal string, default `"42"`). The four limits
must be positive. Fixture times are milliseconds. An adapter converts them to its runtime's unit; it
does not need to run its runtime in milliseconds.

A fixture `base` is the request's Base (§13.8.1) and the unit of `resolved_through`, `outcomes`
and `included`. A node is the attempt `(Base, Sub)`. The journal has one coordinate, the frame:
the model's frame counter starts at 0 and every step of an `advance` adds 1, simulated or not.
It is not reset by `reconnect`. `checkpoint_frame` is a value of that counter, at most its current value.

`state` is the owning GC's gameplay state: `mana`, `cooldowns`, `tags`, `effects`, and, when
`period_ms` is set, `period` with the periodic effect's `elapsed` milliseconds and tick
`count`. With `tick_draws` set, `period` also holds `stream`, the periodic instance's effect
stream (§9.5 rule 3): `{state, increment, draws}` as in model `rng`, starting as the stream of
(`tick_seed`, Sub 0) with no word drawn. An update's `state` may leave `stream` out (§13.8.6);
it never holds a stream of the GC itself: State carries no controller stream. `cooldowns` and `tags` are in application order: the authoritative entries first, in
the order the update supplied them, then one `Base:Sub` label per speculative node in replay
order. A cancelled node adds its cooldown and no tag.

| Operation | Arguments (default) | Meaning |
|---|---|---|
| `submit` | `base`, `nodes`, `predictable` (true), `local_failure` (false), `late_nonpredictable` (false), `seed` (`"42"`) | One independent input: a root (Sub 0, `parent: null`) and its same-frame dependents in increasing Sub order. Each node charges `cost` and grants a cooldown and a tag labelled `Base:Sub`. An optional `target` (a non-empty string) creates a presentation overlay only, never a mutation of another GC; `authority_only` suppresses even that. An optional `blocked_by` (labels, default none) makes the node ineligible while the shown state holds any of them in `tags`, `cooldowns` or `effects`. An optional `draws` (0 to 16, default 0) is the number of raw words the node draws each time it is applied, from the `ugas-pcg32-v1` stream of (`seed`, its Sub); `seed` is the Seed the server assigned to the Base, as unsigned decimal text; any other string, or a value above 2^64−1, is an invalid seed (§13.4), and the request is then not predicted, exactly as with `predictable: false`, whatever its nodes draw. The client predicts when it can and submits to authority exactly once either way. `predictable: false` stands for a request the client declines to predict for a reason other than a §8.3 check it can run (no seed, a non-predictable dependency known before commit, an ability not marked for prediction); an invalid `seed` is the one such reason the model represents itself, traced `authority:B`; a failed activation check is modelled by `blocked_by` or `cost` and traced `ineligible:B:S`. The other two flags make prediction fail after partial work, which is unwound. An adapter may realise `predictable: false` with any such reason it has, as long as it is part of the request's payload. Repeating a `base` with the same payload is a retransmission; a `base` at or below the watermark is retired and ignored. |
| `advance` | `milliseconds`, `frames` (1), `simulation_ms` (`milliseconds`) | Advance local monotonic time by `milliseconds` over `frames` simulated steps. `simulation_ms` is the game time those steps simulate; it differs from `milliseconds` under pause or time scale and does not affect the window. Both totals are split across the frames: step *i* ends at floor(total × *i* / frames) and the last step ends exactly at the total. With `frames: 0` only the clock moves and expiry is checked: nothing is simulated or recorded and per-frame action capacity is not reset; `simulation_ms` must then be absent or zero. |
| `update` | `revision`, `state`, `outcomes`, `resolved_through` (0), `included` (none), `checkpoint_frame` (0), `complete_history` (true), `epoch` (current), `owner` (current) | An authoritative update. It is ignored without error when `epoch` or `owner` does not match or `revision` is not newer. That test comes first: an ignored update is not validated, so its content raises no error and forces no resynchronization. `outcomes` lists complete per-Base results (`accepted` has one boolean per node, in Sub order). `included` lists Bases that `state` already represents and that have no outcome in this update. A Base with an outcome in `outcomes` is incorporated without being listed. No node of an incorporated Base is replayed. `checkpoint_frame` is the client frame `state` represents: recorded steps at or before it are not replayed. `resolved_through` is the contiguous terminal watermark, counted in Bases. `complete_history: false` says the replay suffix is unavailable. |
| `receipt` | `base` | The server received the request. It resolves nothing. |
| `cancel` | `base` | Local cancellation of every node of that Base, in Sub order. Their tags and overlays are removed; their cost and cooldown stay. From then on a replay applies those nodes without tag or overlay, and a tag that an update's `state` lists under one of their `Base:Sub` labels is not shown. The server still decides the outcome. Ignored for an unknown Base, which includes one already at or below the watermark. |
| `reconnect` | `epoch`, `owner` (unchanged) | Retire the current epoch and start `epoch`: speculation, request identities and the watermark are cleared, Base allocation restarts at 1, and prediction stays off until the next accepted update. The owner is kept unless given. |
| `observe` | none | No operation. |

No fixture sets `local_failure` or `late_nonpredictable` on a request with an ineligible node,
so an adapter may attach the failure to the execution of the last node. The runner's tests
keep that true.
`late_nonpredictable` unwinds the whole request, which §13.4 allows wherever the dependency is
found. No fixture sets it on a request with more than one node, so a runtime that unwinds only the
activation and its descendants gives the same observations; the runner's tests keep that true.
This format cannot write a find in a dependent node that keeps the rest of the request
predicted, nor a find after the request was sent or at a replay.

| Observation | Type and order | Meaning |
|---|---|---|
| `state` | object | Gameplay state shown locally: the baseline, minus the tags of locally cancelled attempts, plus surviving speculation. |
| `overlays` | array, ascending | Live cross-GC presentation overlays as `Base:Sub` labels. |
| `pending` | array, ascending | Bases submitted in this epoch with no terminal outcome yet. |
| `journal` | array, journal order | Bases of the speculative requests still in the replay journal. |
| `history_frames` | integer | Records in the replay journal. |
| `ready` | boolean | False while the client awaits an authoritative checkpoint and may not predict. |
| `revision` | integer | Last accepted update revision. |
| `watermark` | integer | Last accepted `resolved_through`. |
| `epoch` | integer | Current connection epoch. |
| `trace` | array, event order | See below. |
| `rolls` | object keyed by `Base:Sub` | Raw words (as `output` in model `rng`) drawn by each surviving speculative node that draws. |

Trace entries:

| Entry | Emitted when |
|---|---|
| `predict:B` | A submit applied at least one node of Base B speculatively. |
| `authority:B` | A submit could not be predicted at all (not ready, not predictable, or over the per-frame action bound). |
| `unwind:B` | A prediction of B failed after it started and its partial work was restored. |
| `send:B` | The one logical request for B went to authority. It follows the prediction attempt (§13.4); retransmissions add nothing. |
| `ineligible:B:S` | Node S of B failed its check (unaffordable, blocked, or its parent did not apply) during prediction or replay. Its descendants each report the same. |
| `replay:B` | An update replayed at least one node of B. A request whose nodes are all ineligible is dropped from the journal without this entry. |
| `replay-step:F` | An update replayed the recorded step of frame F. |
| `cancel:B` | Local cancellation of B. |
| `update:R` | Update revision R was applied and its replay finished. An update that forces recovery emits `resync` instead. |
| `expired` | A window limit was reached and speculation was discarded. |
| `resync` | An invalid update or missing history discarded speculation. |
| `reconnect` | The epoch changed. |

Within one `update`, the replay entries appear in journal order, followed by `update:R`.

### Journal and window rules

- While `ready`, every simulated frame is one journal record, whether or not it has input
  (§13.8.5). A record holds that frame's step and the requests predicted during the frame, so
  `history_frames` counts the frames with at least one retained action. A multi-frame
  `advance` therefore adds one record per frame, and an update can place its checkpoint
  between them. In a record the step comes first: its requests are those submitted after that
  step and before the next one, and replay runs them in that order. A request submitted in a
  frame that has no record opens one without a step, so 15 steps after a request are 16
  records.
- Both window limits are measured from the oldest speculative record still in the journal
  (§13.8.2): time from the local time at which that record's first action began, frames from
  the frame boundary it began at. When an update retires the records before a checkpoint the
  window slides to the oldest one left; when none is left there is no open window.
- The limit is checked before each step and on clock-only advances, against the time at which
  the step runs and the frame number it would produce. At equality the step is not simulated:
  with the defaults, a step that would run 250 ms after the origin, or would be the 16th since
  it, is refused. At most 15 steps are simulated ahead of the origin, and the journal holds at
  most `max_frames` records. Speculation and overlays are discarded, the baseline is shown, and
  `ready` becomes false until the next accepted update. Unresolved requests stay pending.
- While `ready` is false nothing is simulated ahead of the baseline and nothing is recorded.
- A frame may predict at most `max_actions` nodes; a group that does not fit goes to authority
  whole.
- `max_requests` bounds the request identities held in the epoch. A request holds its
  identity from `submit` until the watermark passes its Base, so one with a terminal outcome
  above the watermark still counts. A retransmission adds nothing, and `reconnect` frees all.
- A node is checked at its first prediction and at every replay. The model refuses it for three
  reasons: its parent did not apply, its `cost` is not affordable, or the shown state holds one
  of its `blocked_by` labels. `blocked_by` stands for the §8.3 checks other than cost (a blocking
  tag, a cooldown, a conflicting or blocking activation). An adapter runs its real §8.3 check.
  An ineligible node and its descendants leave the journal;
  eligible siblings stay. The server request keeps all its nodes, and later checkpoints do not
  revive dropped branches.
- `update` supplies authoritative state; the model never simulates the server. An invalid
  update (decreasing or impossible watermark, watermark over a pending input, unknown,
  duplicate, partial or dependency-violating outcomes, a changed terminal outcome, an
  `included` Base never allocated, or a `checkpoint_frame` above the frame counter) fails
  with its error, applies nothing, and forces resynchronization. An outcome or an `included`
  Base at or below the watermark is retired and ignored, whatever result it carries (§13.8.6).
- Draws (§9.5): a node's stream is started again from (`seed`, Sub) each time the node is
  applied, so a replay draws the same words again; it does not continue the stream. The model
  only makes draws at application, so its restart is the "run again from its start" case of
  §9.5 rule 3. A `seed` that is not unsigned decimal text or is above 2^64−1 is a missing seed (§13.4): the request is not predicted, so no stream is created for it, even when none of its nodes draws. `rolls`
  holds only surviving speculation: each replay rebuilds it, expiry, resynchronization and
  `reconnect` empty it, an unwound prediction leaves nothing, and a Base that an update
  incorporates has no entry. A cancelled node still draws. A node's `draws` are raw words of
  its activation stream. With `tick_draws`, each execution of the periodic instance draws
  `tick_draws` raw words from its own stream (§9.5 rule 3), at the position the shown state
  holds: an update replaces that position with the authority's (§13.8.6), so a replayed
  execution continues from it, and an execution with no `stream` in the shown state draws
  nothing (the client does not run that holder's draws). The two streams never share a cursor.
  The model has one periodic instance, no controller stream, no derived seed between a node and
  an effect, and no activation stream in State.
- A cancel record is kept until its request is at or below the watermark and an accepted
  update's `state` no longer lists the node's tag. `reconnect` frees all.

Errors: `request identity reused with different payload`, `invalid or exhausted Base`,
`request budget exhausted`, `invalid Sub allocation`, `invalid parent`,
`time cannot move backwards`, `simulation time requires frame progress`,
`decreasing resolution watermark`, `resolution watermark exceeds allocated inputs`,
`unknown or duplicate outcome group`, `partial group outcome`,
`accepted descendant of rejected parent`, `terminal outcome changed`,
`watermark crossed pending input`, `unknown request`, `checkpoint frame beyond client frame`,
`epoch must change`, `epoch already retired`.

## Scope

The random streams of §9.5 rule 3 are pinned here only as far as the models reach: derived-seed
arithmetic (`R7`), and an instance stream that State carries, that does not share a cursor with
an activation, and that is not drawn when State leaves it out (`R8`). Not pinned here: the
applier drawing a seed before the §9.1 tests, queued and merged instances and Instant effects
(the core format's work); a save that continues a stream (§14.3.6); the activation stream of an
active attempt carried in State, since no model has an attempt that draws after it is
incorporated; the authority producing State, since the models are client-side; a real
Execution Calculation, its draw count and `Predictable = false` (an engine seam); offline
advancement with draws (§14.5).

Production adapters also need tests for their actual task capture/restore, multi-owner
routing, per-byte snapshot limits, spatial inputs, later-frame dependencies, transport
recovery, and external-service transactions. These compact protocol vectors do not claim
to test those engine integrations. Cases are discovered by manifest kind
`behavioral-conformance`; schema-validity cases remain under `conformance/valid` and
`conformance/invalid` and use kind `conformance`.
