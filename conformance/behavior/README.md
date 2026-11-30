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

- **Numbers** compare by value across JSON spellings: `1`, `1.0` and `1e0` are equal. This is
  the only widening. A float expectation such as `0.6303101778030396` is the exact binary64
  value of the result and is compared exactly, with no tolerance; `NextFloat` results are
  multiples of 2^-24, so they survive a binary32 round trip.
- **Booleans** are never numbers: `true` does not equal `1`, at any nesting depth.
- **Objects** compare by key set and value; key order is irrelevant. This applies to `state`,
  `state.period` and `terminal`.
- **Arrays** compare element by element, in order and length. Each array field has a defined
  order, given in the observation tables below, so an adapter must emit that order.
- 64-bit RNG values are **strings** of unsigned decimal digits without leading zeros, never
  JSON numbers.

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
Map error codes to the fixture's strings at the adapter boundary. Additional observation
fields are allowed. A missing field that the fixture checks is a failure.

## Model `rng` (§9.5.1)

`initial`: `seed` (decimal string, default `"42"`), `sub` (0–65534, default 54).

| Operation | Arguments (default) | Meaning |
|---|---|---|
| `next` | `kind` (`raw`), `minimum` (0), `maximum` (1) | Draw one value and append it to `output`. `raw` is the unsigned 32-bit word, `float` is `NextFloat()`, `int` is `NextInt(minimum, maximum)` with an exclusive maximum. The bounds are read only for `int`. |
| `save` | `name` | Checkpoint the generator state and draw cursor under `name`. |
| `restore` | `name` | Restore that checkpoint. `output` is an observation log and is not rewound. |
| `observe` | none | No operation; lets a step assert the current observation. |

| Observation | Type and order | Meaning |
|---|---|---|
| `output` | array, draw order | Every value produced so far. |
| `draws` | integer | Raw words consumed at the current cursor, including rejected integer candidates, excluding the two initialization steps. |
| `state` | decimal string | The 64-bit generator state. |
| `increment` | decimal string | The stream increment, `(sub << 1) \| 1`. |

Errors: `invalid integer range` (bounds outside −2^31 ≤ minimum < maximum ≤ 2^31; nothing is
drawn), `unknown RNG checkpoint`, `RNG work budget exhausted` (the reference budget is 128
raw words per integer call; it fails instead of producing a biased value).

## Model `async` (§8.8)

One GC with a Mana pool and any number of named single-instance abilities.
`initial`: `mana` (100), `default_timeout` (5000 ms, must be positive), `max_requests` (64).

| Operation | Arguments (default) | Meaning |
|---|---|---|
| `start` | `id`, `ability` (`"Spell"`), `cost` (10), `timeout` (`default_timeout`) | Submit an activation request with attempt ID `id`. Synchronous checks run first: an ungranted or blocked owner, an unaffordable cost, a cooldown on the ability, or another pending or active attempt on it rejects the attempt at once. Otherwise it becomes pending with a deadline of now + `timeout`. Repeating a known `id` with the same payload is a retransmission and does nothing; with a different payload it is an error. |
| `resolve` | `id`, `ok` (true) | Deliver the validation result. Ignored unless that attempt is pending. Commits only when `ok`, before the deadline, and every requirement still holds; otherwise the attempt is rejected. |
| `cancel` | `id` | Cancel a pending attempt, or end an active one (its cost and cooldown stay). Ignored for unknown or ended attempts. |
| `advance` | `milliseconds`, `fire_timers` (true) | Advance the monotonic clock. With `fire_timers: false` the clock moves but timeout callbacks are not dispatched yet. |
| `change` | `mana`, `blocked`, `granted`, `commit_fails` | Change only the named requirements. `granted: false` retires every attempt. While `commit_fails` is true every commit transaction fails. |
| `observe` | none | No operation. |

| Observation | Type and order | Meaning |
|---|---|---|
| `mana` | number | Current Mana. |
| `now` | number | Monotonic milliseconds since the start. |
| `commits` | array, commit order | Attempt IDs that committed. |
| `pending` | array, ascending | Pending attempt IDs. |
| `active` | array, ascending | Committed attempts whose activation has not ended. |
| `terminal` | object | Terminal outcome per attempt ID: `Accepted`, `Rejected` or `Cancelled`. |
| `cooldowns` | array, ascending | Abilities on cooldown. Cooldowns do not expire in this model. |
| `tags` | array, ascending | Attempt IDs whose activation-owned tags are held. |
| `trace` | array, event order | See below. |

Trace entries, each suffixed with the attempt ID: `pending:` (entered PendingConfirmation),
`rejected:` (failed at start, by result, by recheck, by commit failure or by deadline),
`accepted:` (committed), `cancelled:` (cancelled or retired while pending), `ended:` (an
active attempt ended by cancellation or ungrant).

Errors: `request identity reused with different payload`, `request budget exhausted`,
`invalid timeout`, `time cannot move backwards`.

## Model `prediction` (§13.4, §13.5, §13.8)

The owning client of one GC in one connection epoch. `initial`: `mana` (100), `max_millis`
(250), `max_frames` (16), `max_actions` (8), `max_requests` (64), `epoch` (1), `owner`
(`"player"`), `period_ms` (0, no periodic effect), `tick_mana` (0). The four limits must be
positive.

`state` is the owning GC's gameplay state: `mana`, `cooldowns`, `tags`, `effects`, and, when
`period_ms` is set, `period` with the periodic effect's `elapsed` milliseconds and tick
`count`. `cooldowns` and `tags` are in application order: the authoritative entries first, in
the order the update supplied them, then one `Base:Sub` label per speculative node in replay
order.

| Operation | Arguments (default) | Meaning |
|---|---|---|
| `submit` | `base`, `nodes`, `predictable` (true), `local_failure` (false), `late_nonpredictable` (false) | One independent input: a root (Sub 0, `parent: null`) and its same-frame dependents in increasing Sub order. Each node charges `cost` and grants a cooldown and a tag labelled `Base:Sub`. An optional `target` creates a presentation overlay only, never a mutation of another GC; `authority_only` suppresses even that. The client predicts when it can and submits to authority exactly once either way. `predictable: false` stands for any failed eligibility check; the other two flags make prediction fail after partial work, which is unwound. Repeating a `base` with the same payload is a retransmission; a `base` at or below the watermark is retired and ignored. |
| `advance` | `milliseconds`, `frames` (1), `simulation_ms` (`milliseconds`) | Advance local monotonic time by `milliseconds` over `frames` simulated steps. `simulation_ms` is the game time those steps simulate; it differs from `milliseconds` under pause or time scale and does not affect the window. Both totals are split across the frames: step *i* ends at floor(total × *i* / frames) and the last step ends exactly at the total. With `frames: 0` only the clock moves and expiry is checked: nothing is simulated or recorded and per-frame action capacity is not reset; `simulation_ms` must then be absent or zero. |
| `update` | `revision`, `state`, `outcomes`, `resolved_through` (0), `included` (none), `checkpoint_frame` (0), `complete_history` (true), `epoch` (current), `owner` (current) | An authoritative update. It is ignored without error when `epoch` or `owner` does not match or `revision` is not newer. `outcomes` lists complete per-Base results (`accepted` has one boolean per node, in Sub order). `included` lists Bases whose execution `state` already represents. `checkpoint_frame` is the client frame `state` represents: recorded steps at or before it are not replayed. `resolved_through` is the contiguous terminal watermark. `complete_history: false` says the replay suffix is unavailable. |
| `receipt` | `base` | The server received the request. It resolves nothing. |
| `cancel` | `base` | Local cancellation: retire that group's presentation. The server still decides the outcome. Ignored for an unknown Base. |
| `reconnect` | `epoch`, `owner` (unchanged) | Retire the current epoch and start `epoch`: speculation, request identities and the watermark are cleared, Base allocation restarts at 1, and prediction stays off until the next accepted update. The owner is kept unless given. |
| `observe` | none | No operation. |

| Observation | Type and order | Meaning |
|---|---|---|
| `state` | object | Gameplay state shown locally: the baseline plus surviving speculation. |
| `overlays` | array, ascending | Live cross-GC presentation overlays as `Base:Sub` labels. |
| `pending` | array, ascending | Bases submitted in this epoch with no terminal outcome yet. |
| `journal` | array, journal order | Bases of the speculative requests still in the replay journal. |
| `history_frames` | integer | Records in the replay journal. |
| `ready` | boolean | False while the client awaits an authoritative checkpoint and may not predict. |
| `revision` | integer | Last accepted update revision. |
| `watermark` | integer | Last accepted `resolved_through`. |
| `epoch` | integer | Current connection epoch. |
| `trace` | array, event order | See below. |

Trace entries:

| Entry | Emitted when |
|---|---|
| `predict:B` | A submit applied at least one node of Base B speculatively. |
| `authority:B` | A submit could not be predicted at all (not ready, not predictable, or over the per-frame action bound). |
| `unwind:B` | A prediction of B failed after it started and its partial work was restored. |
| `send:B` | The one logical request for B went to authority. It follows the prediction attempt (§13.4); retransmissions add nothing. |
| `ineligible:B:S` | Node S of B failed its recheck (unaffordable, or its parent did not apply) during prediction or replay. Its descendants each report the same. |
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
  between them.
- Both window limits are measured from the oldest speculative record still in the journal
  (§13.8.2): time from the local time at which that record's first action began, frames from
  the frame boundary it began at. When an update retires the records before a checkpoint the
  window slides to the oldest one left; when none is left there is no open window.
- The limit is checked before each step and on clock-only advances. At equality (250 ms or
  16 steps by default) the step is not simulated: speculation and overlays are discarded, the
  baseline is shown, and `ready` becomes false until the next accepted update. Unresolved
  requests stay pending.
- While `ready` is false nothing is simulated ahead of the baseline and nothing is recorded.
- A frame may predict at most `max_actions` nodes; a group that does not fit goes to authority
  whole.
- Replay rechecks each node. An ineligible node and its descendants leave the journal;
  eligible siblings stay. The server request keeps all its nodes, and later checkpoints do not
  revive dropped branches.
- `update` supplies authoritative state; the model never simulates the server. An invalid
  update (decreasing or impossible watermark, watermark over a pending input, unknown,
  duplicate, partial or dependency-violating outcomes, or a changed terminal outcome) fails
  with its error, applies nothing, and forces resynchronization.
- Cancelled-presentation records are freed once their request passes the watermark.

Errors: `request identity reused with different payload`, `invalid or exhausted Base`,
`request budget exhausted`, `invalid Sub allocation`, `invalid parent`,
`time cannot move backwards`, `simulation time requires frame progress`,
`decreasing resolution watermark`, `resolution watermark exceeds allocated inputs`,
`unknown or duplicate outcome group`, `partial group outcome`,
`accepted descendant of rejected parent`, `terminal outcome changed`,
`watermark crossed pending input`, `unknown request`, `epoch must change`,
`epoch already retired`.

## Scope

Production adapters also need tests for their actual task capture/restore, multi-owner
routing, per-byte snapshot limits, spatial inputs, later-frame dependencies, transport
recovery, and external-service transactions. These compact protocol vectors do not claim
to test those engine integrations. Cases are discovered by manifest kind
`behavioral-conformance`; schema-validity cases remain under `conformance/valid` and
`conformance/invalid` and use kind `conformance`.
