# UGAS Genre Pack: Puzzle

> Tile-matching puzzle: a score resource and a move economy, a swap/match/cascade loop, and a
> match-scoring pipeline that multiplies a base match by a combo factor and a chain factor
> (`BaseMatchValue × ComboMultiplier × (1 + ChainLength)`).

This pack is the copy-and-extend companion to the **Puzzle (2048-style) case study** in the core
spec (Section 16.4). It ships the matching Attributes, Tags, Abilities, and Effects as
schema-conformant entities, plus a worked board example. Match-3 is the concrete seed; the scoring
factors, move economy, and cascade chain generalize across the wider puzzle family.

## What's in this pack

| File | Purpose |
|------|---------|
| `spec.adoc` | Additional Puzzle specification — extends, never replaces, the core spec |
| `entities/attribute_set.yaml` | `PuzzleBoardSet`: score, move/time economy, combo & chain multipliers, telemetry |
| `entities/tag_registry.yaml` | Puzzle tags: board states, level phases, tile types, powerups, ability types |
| `entities/effect_match_clear.yaml` | Instant; runs `ExecCalc_MatchScore` to bank the match product into `Score` |
| `entities/effect_combo_build.yaml` | `HasDuration` 2.5, `RunInParallel`: `+1` `ComboMultiplier` per match scored in the last 2.5 (combo factor) |
| `entities/effect_cascade_chain.yaml` | `Infinite`, `RunInParallel`: `+1` `ChainLength` per cascade until the board settles (chain factor); grants `Puzzle.State.Cascading` |
| `entities/effect_board_resolving.yaml` | `Infinite`; grants `Puzzle.State.Matching` while a move resolves |
| `entities/effect_level_phase.yaml` | `GE_PhasePlaying` / `GE_PhaseCleared` / `GE_PhaseGameOver`: `Infinite` effects granting the level-phase tags |
| `entities/effect_board_stuck.yaml` | `Infinite` board-owned state granting `Puzzle.State.Stuck` |
| `entities/effect_special_tile_selected.yaml` | `Infinite` board-owned state granting `Tile.Type.Special` while a special tile is selected |
| `entities/effect_powerup_bomb.yaml` | Instant board-clear bonus, `AttributeBased` on `BaseMatchValue` |
| `entities/effect_time_bonus.yaml` | Instant `+TimeRemaining` top-up for timed modes |
| `entities/effect_move_cost.yaml` | Instant `-1 MovesRemaining`, the cost of every swap and powerup |
| `entities/effect_hint_cooldown.yaml` | 10 s cooldown on `GA_UseHint` |
| `entities/ability_swap_tiles.yaml` | `GA_SwapTiles`: the core move; costs `1` move, scores the match, holds the resolving state until the board settles |
| `entities/ability_activate_powerup.yaml` | `GA_ActivatePowerup`: detonate a special tile (`GE_PowerupBomb`) |
| `entities/ability_use_hint.yaml` | `GA_UseHint`: free assist on a cooldown |
| `entities/input_actions.yaml` | `SelectTile`, `ActivatePowerup`, `UseHint` actions |
| `entities/input_action_set_board.yaml` | `BoardControls`: the input context active during a live level |
| `entities/input_mapping_board_touch.yaml` | Touch bindings (tap/swipe/double-tap) — the primary scheme |
| `entities/input_mapping_board_pc.yaml` | Mouse + keyboard bindings mirroring the touch scheme |
| `entities/gameplay_controller.yaml` | Board configuration at level start (defaults + `GE_PhasePlaying` startup effect); the worked scoring example is in `spec.adoc` |

## How to use

1. Read `spec.adoc` for the genre-specific design (especially the match-scoring pipeline).
2. Copy the entity files in `entities/` into your project and adapt them.
3. They validate against the core `schemas/*.yaml`, so AI agents (e.g. the
   `ugas-schema-author` skill) can load and extend them directly.
4. Implement the engine seams listed below; everything else is data.
5. Run `python scripts/validate_schema_examples.py` after changes.

## Engine seams

Summarised from the "Engine seams" section of `spec.adoc` (core spec §15.5):

- **Execution calculation** `ExecCalc_MatchScore`: adds `BaseMatchValue × ComboMultiplier × (1 + ChainLength)` to `Score`, writes `LastMatchScore` and `TilesCleared`.
- **Board resolver** (title logic): finds matches and applies gravity; per cascade applies `GE_CascadeChain`, `GE_MatchClear`, `GE_ComboBuild`, in that order.
- **Gameplay event** `Event.Puzzle.BoardSettled`: sent once per resolving move when the board is at rest.
- **Presentation task** `WaitConfirm`: second-tile / special-tile confirmation; cancels the ability for a swap that forms no match.
- **Attribute thresholds**: `Score ≥ TargetScore` → remove `GE_PhasePlaying`, apply `GE_PhaseCleared`; `MovesRemaining` (or `TimeRemaining`) `0` → apply `GE_PhaseGameOver`.
- **Board-owned state**: `GE_BoardStuck`, `GE_SpecialTileSelected`.
- **Level clock** for timed modes (drains `TimeRemaining`) and the hint highlight.

## Published spec

<!-- Link to the built HTML once published, e.g. v<version>/genres/puzzle/index.html -->
