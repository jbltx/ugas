# Conventions

What the viewer and runtime do for every game without any authoring: visuals, physics, the mover, teams, input and key names.

## Quick start

Needs Node 24 or newer and pnpm 11.

```sh
pnpm install
pnpm dev
```

Open `http://localhost:5173/?game=arena`. Query parameters:

- `game`: folder name under `games/` (default `arena`).
- `scene`: scene `name` (default: the first scene).
- `paused=1`: physics starts paused; only `window.ugas.advance()` steps it.

If a game fails to load, the page lists the issues instead of the scene.

The HUD shows each instance's controller and team, lists its abilities, with their `inputId` in brackets and a dot while active, and the active action sets.

In the arena, the left mouse button casts the fireball (action `Fire`).

`games/duel` is a minimal sample of our own: a player and a training dummy, one ability, one input mapping. Open `http://localhost:5173/?game=duel`, move with WASD and press Space to cast `Strike`: 20 Mana, 1 s cooldown, it hits the nearest hostile controller within 3 units 0.3 s after the press.

## Conventions

The viewer and runtime apply these without any authoring.

- **Visuals by primitive.** Each placement is a capsule with feet at `position`, coloured from its controller name. Regions are translucent spheres, boxes or capsules with no collider. Spawn points are small rings. The ground is a fixed plane at y = 0.
- **Cues (§12).** The viewer shows every cue on the instance it is on, coloured by a hash of its tag: a burst (`Execute`) is a ring that expands on the ground with a fading flash around the capsule, for about a second; a looping cue (`Add` until `Remove`) is a pulsing ring at the feet. The HUD lists the last six cues with their tag, type, instance, source, level and time. No cue asset is needed; nothing in the data picks a visual.
- **Physics.** Rapier runs in the viewer at 1/60 s. Placements are dynamic bodies with locked rotation. After each step the viewer reports every body pose as an anchor.
- **Mover.**
  - A controlled instance is an enabled placement with a `playerIndex` (§11.9, §18.2): local player n controls the placement with `playerIndex: n` at load, until `setPlayerInstance` changes it. A placement without one is not controlled and receives no input. Two enabled placements with one `playerIndex` are refused at load.
  - Player 0 is the default: `setRawInput` without a player, the viewer's keyboard, and the snapshot's `actions` and `actionSets`. A scene with no `playerIndex: 0` placement gives player 0 nothing to control.
  - It moves each controlled instance from its own player's input. It reads the `Axis2D` action named `Move`: the value of its binding in the active sets that is on, after its modifiers, from the raw input as set. A binding hidden by a higher-`priority` one, latched until its input is released, or still in its `holdThreshold` gives no value. Any binding works: a composite (Up/Down/Left/Right), two single-axis inputs or a stick. With several bindings on, the highest `priority` gives the value; values are never summed. A stick can be set in one call, `setRawInput('Gamepad.LeftStick', [x, y])`. A game with no `Move` binding uses WASD.
  - Speed is the Current Value of `MoveSpeed`, default 5 when the instance registers none. The arena declares `MoveSpeed` 5 in `CombatStatsSet`.
  - `intent.velocity = [x, 0, -y] * speed`, diagonal normalised. Forward is -z. The runtime only publishes the intent; the host moves the body. These host conventions are listed in [docs/playtest.md](playtest.md#host-conventions).
- **Teams.** An instance's `team` is its placement's `team`, else its controller configuration's, else none (§17.2). `affiliation` reads teams, not tags.
- **Input to abilities.**
  - The runtime uses the game's input mapping with `platform: PC` and the one with no `platform`; in a set, the PC bindings come first. At most one mapping per set and platform: a repeated pair is refused, none of its mappings apply.
  - Each player's action sets are active by the tags of the instance it controls (§11.3).
  - Title code may give a player another instance, or none, with `setPlayerInstance` (§11.9). From the next tick the player's held actions turn off without `OnReleased`, its holds and buffer are dropped, and a key it already holds stays off on the new instance until released.
  - Each player has its own remaps (§11.8). `remapBinding` returns a result that says what changed or why nothing did; it does not throw for a remap it refuses. A changed binding turns off without `OnReleased` and its new key stays off until released.
  - A player's action edge activates the grants of the instance it controls whose `inputId` equals the action `name`.
  - No target is supplied, so tasks that need one pick the nearest.
  - Raw input set between two ticks is processed at the next tick, in call order, before the events due at it (§11.10).
  - When one input change turns several actions on or off, their edges trigger by set (higher `priority` first, then `name`), then in binding order.
  - Several bindings of one action are alternatives. Several `inputs` of one `Digital` binding are a chord: all must be on. An axis binding is on when one of its inputs is.
  - `WhileHeld` triggers when the action turns on, then once at each later tick while it stays on.
  - A set that becomes active while a bound input is held keeps the action off until the next press. A set that stops being active turns its actions off without `OnReleased`, unless another active set still provides them.
  - Two active sets of equal `priority` with one action: the set whose `name` comes first in ordinal order wins.
  - A `Digital` or `Axis1D` binding's `modifiers` process each input value; the input is on when the result is nonzero.
  - A binding with `holdThreshold` turns on once its input has stayed on that long, at that exact instant whatever the tick size. At that instant it is ordered like a wait that began at the press.
  - A set that becomes active while a hold binding's input is held starts no hold. The next press does.
  - An on binding of a `consumeInput` action hides its inputs from other actions' bindings of lower `priority`: give a chord such as Shift+1 a higher `priority` than a plain 1. A hidden binding is off without `OnReleased` and stays off until its key is released.
  - A set with `inputBuffer.enabled` keeps a press that activated nothing for `bufferWindow` seconds and retries it at each tick (§11.7). A completed hold counts as a press. An entry is dropped once the set it came through is no longer active. One buffer holds every set's entries; a set's `maxBufferSize` drops that set's oldest.
- **Key names** (`packages/viewer/src/keys.ts`, from `KeyboardEvent.code`). Both name key positions on a US QWERTY layout:
  - Used by the pinned spec's examples and genre packs: `Key.<Letter>` (`Key.W`), the digit row as `Key.0`..`Key.9`, `Key.Space`, `Key.LeftShift`, `Key.Escape`.
  - The rest follows the §11.4 keyboard catalogue ([jbltx/ugas#162](https://github.com/jbltx/ugas/pull/162)): `Key.F1`..`Key.F12`, `Key.Enter`, `Key.Tab`, `Key.Backspace`, `Key.Delete`, `Key.Insert`, `Key.Home`, `Key.End`, `Key.PageUp`, `Key.PageDown`, `Key.CapsLock`, Left/Right `Shift`, `Ctrl`, `Alt`, `Meta` (`Key.LeftCtrl`), `Key.UpArrow` and the other arrows, `Key.Minus`, `Key.Equals`, `Key.LeftBracket`, `Key.RightBracket`, `Key.Backslash`, `Key.Semicolon`, `Key.Quote`, `Key.Comma`, `Key.Period`, `Key.Slash`, `Key.Backquote`, `Key.Numpad0`..`Key.Numpad9`, `Key.NumpadAdd`, `Key.NumpadSubtract`, `Key.NumpadMultiply`, `Key.NumpadDivide`, `Key.NumpadDecimal`, `Key.NumpadEnter`.
  - Any other key is ignored.
