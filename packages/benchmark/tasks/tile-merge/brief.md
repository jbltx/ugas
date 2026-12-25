Build me the gameplay data for the board of a tile-merge number puzzle, in one go, no questions. Tiles land on a small board, two tiles of one tier merge into one tile of the next tier, merges score, and the board can fill up. The game draws the board and decides where tiles sit, so the data only counts tiles; when the player acts, the game makes the board use the matching ability on itself. Leave position and team out of the data.

- The board starts with 0 `Score`, 6 `Space` (free cells), and 0 tiles of each tier: `Tier1`, `Tier2` and `Tier3` count the tiles of tiers 1, 2 and 3.
- Spawn: one new tier 1 tile lands, which takes one Space. It cannot be used with no Space left. A spawn also ends the combo at once (see below).
- Merge: there is one merge ability per tier. It takes two tiles of its tier and makes one tile of the next tier, so it frees one Space. It cannot be used with fewer than two tiles of its tier. Merging tier 1 tiles scores 4, tier 2 tiles scores 9, and tier 3 tiles scores 20.
- Merging two tier 3 tiles makes the goal tile: the board has won. It then has the tag `State.Board.Won` for good, and no ability can be used any more. The goal tile is not counted in any tier but still takes one Space, so this merge frees one Space like the others.
- Combo: every merge opens the combo for 3 seconds, counted from that merge, and a merge while it is open restarts those 3 seconds. A merge made while the combo is already open scores 5 more; the merge that opens it does not. While the combo is open the board has the tag `State.Board.Combo` and shows the looping cue `GameplayCue.Board.Combo`.
- Clear: costs 10 Score and cannot be used with less. All tier 1 tiles are removed and their Space is freed. After a clear, Clear cannot be used again for 5 seconds. Clearing with no tier 1 tile still works and costs 10. Clear does not touch the combo or the other tiers.
- An ability that cannot be used changes nothing. Each tag named here is held at most once.

Use these names:

- attribute set `BoardAttributes` with `Score`, `Space`, `Tier1`, `Tier2` and `Tier3`; you may add other attributes of your own
- abilities `GA_Spawn`, `GA_Merge1`, `GA_Merge2`, `GA_Merge3` (merge two tiles of tier 1, 2 or 3) and `GA_Clear`
- controller `GC_Board`, which has all five abilities

Write the entity files as YAML under `ugas/board/entities/`, including the tag registry.
