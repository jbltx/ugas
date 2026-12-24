# Architecture

The rules the two packages follow, the repository layout, determinism and how versions are pinned.

## Status

Milestone 3. Implemented:

- Attributes (§5, §6), Gameplay Tags (§7) and Gameplay Effects (§9), on one Gameplay Controller per placed instance (`packages/runtime/src/gc/`). Modifier magnitudes are static `ScalableFloat` values or `AttributeBased` (§9.4.2).
- Effect scheduling by due time. Results do not depend on the host's update step.
- Scene regions (§17.4) apply and remove their effects and `grantedTags` as instances enter and leave.
- Abilities (§8): grant, activation checks, commit with cost and cooldown, cancel, tag relationships (`src/gc/abilities.ts`).
- Ability tasks (§10.7, §10.8): the core tasks, with waits scheduled by due time.
- Effects applied from one controller to another, and one order of events for all controllers at one instant (§9.3).
- Spatial queries and the default team model (§17.1 to §17.3, `src/gc/spatial.ts`). Teams come from the data: the controller configuration's `team`, replaced by the placement's.
- Input routing (§11, `src/input.ts`): mappings, action sets, `OnPressed`, `OnReleased` and `WhileHeld`, routing to grants by `inputId`.
- State persistence (§14, `src/persistence.ts`, `src/world-save.ts`): a controller's `GCSnapshot` and a world save, see [persistence.md](persistence.md).

Not implemented: the prediction authority side and the network wire format.

## Rules

- `@ugas/runtime` is headless. It has no three.js and no React, and runs in Node and in the browser. A test enforces this.
- `@ugas/viewer` is fixed code. It only reads runtime state (the snapshot). It writes to the runtime through exactly two seams:
  - spatial anchors (§17.1): `setAnchorPose(id, position, rotation)`;
  - raw input: `setRawInput('Key.D', 1)`. The viewer forwards keys, and the left, right and middle mouse buttons pressed on the canvas (`Mouse.LeftButton`). It releases them all when the window loses focus.
- Agents write UGAS data only, under `games/<name>/entities/`. No code per game.

## Layout

```
games/<name>/entities/*.yaml   UGAS data (the agent's write surface)
games/<name>/playtests/*.json  playtest scripts
packages/runtime/              @ugas/runtime: loader, world, seams, mover, playtest, CLI
packages/runtime/conformance/  conformance harness and baseline.json
packages/viewer/               @ugas/viewer: Vite + React + three + Rapier
```

## Determinism

- Headless playtests are reproducible by construction. The runtime reads no clock and no random source; time comes from the host. A test bans `Math.random`, `Date.now`, `performance.now` and `new Date(` under `packages/runtime/src`.
- Browser stepped mode (`?paused=1`) is reproducible on one machine. Across machines, Rapier float results may differ.
- Real-time browser play is not reproducible.
- The two hosts differ: headless has no gravity and no collisions, positions follow the move intent directly. Moving right for 1 s gives x = 5 headless and about 4.95 in the browser.
- Effect scheduling uses due times, so gameplay state does not depend on the step size.
- Gameplay randomness will come only from the UGAS §9.5.1 generator when it lands.

## Versions

All pins live in the `catalog:` of `pnpm-workspace.yaml`, with an override forcing a single `three`. Bump `three`, `@types/three`, `@react-three/fiber` and `@react-three/rapier` together. Check with `pnpm why three` (one version).

`minimumReleaseAgeExclude` in `pnpm-workspace.yaml` exempts the exact version of `@ugas/spec` 1.0.0-draft.37 from pnpm's release-age guard, because it was published recently. Remove the entry once it ages. No other package is exempt: pin versions old enough to pass the guard.

## Changes

The repo uses [Changesets](https://changesets.dev). Every change that affects a package adds a file under `.changeset/`: run `pnpm changeset`, or write it by hand. It names the packages with a bump each and says what changed, starting with `[Added]`, `[Changed]` or `[Fixed]`.

`pnpm changeset status` lists what is pending. Releases go through the `chore: release` PR; see [RELEASING.md](../RELEASING.md).
