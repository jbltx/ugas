## 11. Input Integration

### 11.1 Command Pattern Overview

The UGAS input system implements the Command pattern to decouple hardware inputs from ability execution. This separation enables:

- Controller remapping without code changes

- Platform-specific input schemes

- Input buffering and queuing

- Context-driven input switching via Gameplay Tags

The input layer defines four formal entity schemas that sit between raw hardware and the ability system:

``` mermaid
flowchart TB
    accTitle: Input integration pipeline
    accDescr: Device input passes through a modifier pipeline to an action identified by InputID, then through an action set context to ability activation.
    Device[Device Input] --> Modifiers[Modifier Pipeline]
    Modifiers --> Action["Action (InputID)"]
    Action --> ActionSet["Action Set (context)"]
    ActionSet --> Ability[Ability Activation]
```

The *Mapping* entity connects Device Inputs to Actions, applying Modifiers along the way. Action Sets group Actions into switchable contexts driven by Gameplay Tags on the owning GC.

### 11.2 Input Actions

An Input Action is a named, semantic input intent — the logical "what", not the physical "how". Actions decouple gameplay logic from hardware: an ability binds to the Action `Fire`, never to `Mouse.LeftButton`.

Each Action declares a value type and a trigger behavior:

| Value Type | Description |
|----|----|
| Digital | Boolean on/off. Emits Started/Ongoing/Completed trigger events. |
| Axis1D | Single float axis (e.g. throttle, steering). Emits a continuous value each frame while nonzero. |
| Axis2D | Two-component vector (e.g. movement direction, camera look). |
| Axis3D | Three-component vector (e.g. VR hand position, gyroscope orientation). |

| Trigger Behavior | Description |
|----|----|
| OnPressed | Fire once when input goes from zero to nonzero (default). |
| OnReleased | Fire once when input returns to zero. |
| WhileHeld | Fire every frame while input is nonzero. |
| OnTap | Fire once at a release that comes at most `TapThreshold` seconds after its press. |
| OnDoubleTap | Fire once at the release that completes a second tap, pressed at most `DoubleTapWindow` seconds after the first tap’s release. |

#### Taps

Press and release are the Action turning on and off (§11.10 rule *When an Action is on*). Their times are the tick times of the input calls that make them (§11.10 rule *An input change is an outside call*). A *tap* is a press and the next release with `release time ⇐ press time + TapThreshold`.

1.  **`OnTap`.** The Action triggers at the release call that completes a tap. It is decided at that call; nothing is scheduled. A press held longer than `TapThreshold` triggers nothing.

2.  **`OnDoubleTap`.** The Action triggers at the release call that completes a second tap with `second press time ⇐ first release time + DoubleTapWindow`. After it triggers, the count starts again: a third tap is the first tap of a new pair and does not pair with the second. A press that comes after the window is the press of a new first tap. A press held longer than `TapThreshold` is no tap and clears the pending first tap at its release, since nothing is scheduled.

``` yaml
Name: Fire
ValueType: Digital
TriggerBehavior: OnPressed
ConsumeInput: true
Tags:
  ActionTags:
    - Input.Type.Combat
Metadata:
  DisplayName: Fire Weapon
  Category: Combat
```

The `Name` field is the value that `InputID` fields on `GrantedAbilities` (§4) and `WaitInputRelease` tasks (§10.3) resolve to. Implementations MUST use exact string matching between `Action.Name` and `InputID`.

`ConsumeInput` controls whether this Action hides the Device Inputs it uses from other Actions. When it is `true` (the default), a binding of this Action that is on hides each Device Input it uses from the bindings of other Actions that have a strictly lower binding `Priority` (§11.5). Only binding `Priority` counts; the Action Set’s `Priority` decides which set owns an Action (§11.3), not what is hidden. Equal priorities hide nothing. A binding that is itself hidden consumes nothing. When `ConsumeInput` is `false`, the binding hides nothing. A hidden binding is treated as off (§11.10).

`Tags.ActionTags` are metadata for title logic and tools. This specification defines no behaviour for them. To block an ability while a tag is present, put the tag in the ability’s `ActivationBlockedTags` (§8).

### 11.3 Action Sets

An Action Set is a context-based group of Actions that are active together. When a player enters a vehicle, the `OnFoot` set deactivates and the `InVehicle` set activates — driven by the same tag-based activation rules that govern abilities.

``` yaml
Name: OnFoot
Actions:
  - Move
  - Look
  - Fire
  - Aim
  - Reload
  - Jump
  - Sprint
Priority: 0
ActivationTags:
  RequiredTags:
    - State.Alive
  BlockedTags:
    - State.InVehicle
    - State.Cutscene
InputBuffer:
  Enabled: true
  BufferWindow: 0.12
  MaxBufferSize: 2
```

#### Activation Rules

Action Sets activate and deactivate based on the owning GC’s tag state, evaluated whenever owned tags change:

1.  ALL tags in `ActivationTags.RequiredTags` MUST be present on the GC (AND logic).

2.  NONE of the tags in `ActivationTags.BlockedTags` MAY be present (OR logic to block).

3.  Multiple Action Sets MAY be active simultaneously. When two active sets contain the same Action, the set with the highest `Priority` wins for that Action.

4.  When `Exclusive` is `true`, activating this set deactivates all other non-exclusive sets at the same or lower priority. This is appropriate for modal contexts (vehicle controls, cutscenes, menu navigation).

The runtime SHOULD store the list of currently active Action Set names on the GC’s `ActiveActionSets` field for debugging and serialization.

#### Per-Set Input Buffering

Each Action Set MAY carry its own `InputBuffer` configuration (see §11.7). A set without one does not buffer. This enables per-context tuning:

- Fighting games: aggressive buffering (0.1s window, 5 buffer size)

- Platformers: moderate buffering (0.15s window, 3 buffer size)

- Menus: no buffering (avoid accidental double-confirms)

- Driving: no buffering (analog inputs are continuous, not event-based)

### 11.4 Device Inputs

A Device Input is a canonical, engine-agnostic identifier for a physical input on a hardware device. Device Inputs are referenced inline within Mappings using a `Device` + `Input` pair — they are not standalone entity files, since hardware is a finite catalogue, not game-specific authored data.

Identifiers use hierarchical dot notation, `{Category}.{Identifier}`. For the `Keyboard`, `Mouse`, `Gamepad` and `Gyro` devices the catalogue below is closed: a Mapping that names any other identifier for one of these devices is invalid, so that a Mapping written for one implementation binds the same inputs in every other. The schema (`schemas/input_mapping.json`) carries the same lists.

<table style="width:99%;">
<colgroup>
<col style="width: 16%" />
<col style="width: 16%" />
<col style="width: 66%" />
</colgroup>
<thead>
<tr>
<th style="text-align: left;">Device</th>
<th style="text-align: left;">Reports</th>
<th style="text-align: left;">Inputs</th>
</tr>
</thead>
<tbody>
<tr>
<td style="text-align: left;"><p>Keyboard</p></td>
<td style="text-align: left;"><p>Button</p></td>
<td style="text-align: left;"><p><code>Key.A</code> to <code>Key.Z</code>, <code>Key.0</code> to <code>Key.9</code>, <code>Key.F1</code> to <code>Key.F12</code></p>
<p><code>Key.Space</code>, <code>Key.Enter</code>, <code>Key.Escape</code>, <code>Key.Tab</code>, <code>Key.Backspace</code>, <code>Key.Delete</code>, <code>Key.Insert</code>, <code>Key.Home</code>, <code>Key.End</code>, <code>Key.PageUp</code>, <code>Key.PageDown</code>, <code>Key.CapsLock</code></p>
<p><code>Key.LeftShift</code>, <code>Key.RightShift</code>, <code>Key.LeftCtrl</code>, <code>Key.RightCtrl</code>, <code>Key.LeftAlt</code>, <code>Key.RightAlt</code>, <code>Key.LeftMeta</code>, <code>Key.RightMeta</code></p>
<p><code>Key.UpArrow</code>, <code>Key.DownArrow</code>, <code>Key.LeftArrow</code>, <code>Key.RightArrow</code></p>
<p><code>Key.Minus</code>, <code>Key.Equals</code>, <code>Key.LeftBracket</code>, <code>Key.RightBracket</code>, <code>Key.Backslash</code>, <code>Key.Semicolon</code>, <code>Key.Quote</code>, <code>Key.Comma</code>, <code>Key.Period</code>, <code>Key.Slash</code>, <code>Key.Backquote</code></p>
<p><code>Key.Numpad0</code> to <code>Key.Numpad9</code>, <code>Key.NumpadAdd</code>, <code>Key.NumpadSubtract</code>, <code>Key.NumpadMultiply</code>, <code>Key.NumpadDivide</code>, <code>Key.NumpadDecimal</code>, <code>Key.NumpadEnter</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Mouse</p></td>
<td style="text-align: left;"><p>Button</p></td>
<td style="text-align: left;"><p><code>Mouse.LeftButton</code>, <code>Mouse.RightButton</code>, <code>Mouse.MiddleButton</code>, <code>Mouse.BackButton</code>, <code>Mouse.ForwardButton</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Mouse</p></td>
<td style="text-align: left;"><p>Axis</p></td>
<td style="text-align: left;"><p><code>Mouse.Axis</code> (2D motion), <code>Mouse.Axis.X</code>, <code>Mouse.Axis.Y</code>, <code>Mouse.Scroll</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Gamepad</p></td>
<td style="text-align: left;"><p>Button</p></td>
<td style="text-align: left;"><p><code>Gamepad.FaceBottom</code> (A/Cross), <code>Gamepad.FaceRight</code> (B/Circle), <code>Gamepad.FaceLeft</code> (X/Square), <code>Gamepad.FaceTop</code> (Y/Triangle), <code>Gamepad.LeftShoulder</code>, <code>Gamepad.RightShoulder</code>, <code>Gamepad.LeftStickPress</code>, <code>Gamepad.RightStickPress</code>, <code>Gamepad.DPad.Up</code>, <code>Gamepad.DPad.Down</code>, <code>Gamepad.DPad.Left</code>, <code>Gamepad.DPad.Right</code>, <code>Gamepad.Start</code>, <code>Gamepad.Select</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Gamepad</p></td>
<td style="text-align: left;"><p>Axis</p></td>
<td style="text-align: left;"><p><code>Gamepad.LeftTrigger</code>, <code>Gamepad.RightTrigger</code>, <code>Gamepad.LeftStick</code> (2D), <code>Gamepad.LeftStick.X</code>, <code>Gamepad.LeftStick.Y</code>, <code>Gamepad.RightStick</code> (2D), <code>Gamepad.RightStick.X</code>, <code>Gamepad.RightStick.Y</code></p></td>
</tr>
<tr>
<td style="text-align: left;"><p>Gyro</p></td>
<td style="text-align: left;"><p>Axis</p></td>
<td style="text-align: left;"><p><code>Gyro.Pitch</code>, <code>Gyro.Yaw</code>, <code>Gyro.Roll</code></p></td>
</tr>
</tbody>
</table>

1.  **Keys are positions, not characters.** A `Key.*` identifier names the key at that position on a US QWERTY layout, whatever the player’s layout prints on it: `Key.W`, `Key.A`, `Key.S`, `Key.D` are the same four keys on an AZERTY keyboard. `Key.0` to `Key.9` are the digit row; the numeric keypad has its own identifiers.

2.  **On these devices a gesture is not an input.** A double click, a tap or a hold is the `TriggerBehavior` of the Action (§11.2) or the `HoldThreshold` of the binding (§11.5), applied to a catalogued input. There is no identifier such as `Mouse.LeftButton.Double`.

3.  **Touch is not catalogued in this version.** A `Touch` identifier follows the same notation and starts with `Touch.`: for example `Touch.Tap`, `Touch.Swipe`, and on-screen controls the title defines, such as `Touch.Button.Hint` or `Touch.Region.Left`.

4.  **Other hardware uses `Custom`.** VR controllers, flight sticks, steering wheels and keys outside the catalogue use `Device: Custom` with a `CustomDeviceName`; their identifiers are the title’s own.

5.  **An uncatalogued input reports what the host declares.** For a `Touch` or `Custom` input, the host declares, when it bridges the input, how many components it reports; an input for which it declares nothing reports one. A runtime MUST NOT guess the count from the identifier: `Custom.Stick` is not a stick unless the host says so.

Implementations MUST bridge canonical Device Input identifiers to their engine-specific equivalents at runtime.

### 11.5 Input Mappings

A Mapping binds one or more Device Inputs to an Action, within an Action Set and optional platform context. This is the core data file that designers author to define "what button does what."

``` yaml
ActionSet: OnFoot
Platform: PC
Bindings:
  - Action: Fire
    Inputs:
      - Device: Mouse
        Input: Mouse.LeftButton

  - Action: Move
    CompositeInputs:
      Up:
        Device: Keyboard
        Input: Key.W
      Down:
        Device: Keyboard
        Input: Key.S
      Left:
        Device: Keyboard
        Input: Key.A
      Right:
        Device: Keyboard
        Input: Key.D

  - Action: Look
    Inputs:
      - Device: Mouse
        Input: Mouse.Axis.X
      - Device: Mouse
        Input: Mouse.Axis.Y
    Modifiers:
      - MouseSensitivity
```

#### Binding Types

*Simple binding*: A single Device Input maps to an Action. The most common case.

*Chord binding*: When the bound Action’s value type is `Digital`, multiple Device Inputs in the `Inputs` array must all be active simultaneously for the binding to fire. Used for modifier keys (Shift+1 for an alternate ability slot). When a chord and a simple binding of another Action share an input, the chord SHOULD have a higher `Priority` and its Action `ConsumeInput: true`, so that the simple binding is hidden while the chord is on (§11.2).

#### Hold Bindings

A binding with a `HoldThreshold` turns on when its value has been nonzero, after its modifiers, without interruption for `HoldThreshold` seconds of tick time. Released earlier, the binding never turns on. The timing is fixed in §11.10.

*Axis binding*: When the bound Action’s value type is `Axis2D` or `Axis3D`, the `Inputs` array is not a chord. Its entries supply the components of the Action’s value in declaration order — the first entry is X, the second Y, the third Z — and each component is read independently every frame, so an entry at rest contributes zero and does not prevent the binding from producing a value. The array MUST contain either one entry per component (two for `Axis2D`, three for `Axis3D`), each naming a single-axis input such as `Mouse.Axis.X` or `Gamepad.LeftStick.Y`, or exactly one entry naming an input that already reports a vector of that size, such as `Gamepad.RightStick`. This is what makes the `Look` binding above a 2D look vector and not a chord. A `Digital` or `Axis1D` binding takes one-component Device Inputs only: an entry that names a vector Device Input, such as `Gamepad.LeftStick` (§11.4), is an authoring error, and the binding does not read its length. The composed vector is the raw value that enters the binding’s `Modifiers` pipeline (§11.6). An `Axis1D` Action takes its value from a single entry.

*Composite binding*: The `CompositeInputs` object composes multiple digital inputs into an axis value. This is how WASD keys produce a 2D movement vector on keyboard. Each slot is `1` while its input is held and `0` otherwise; an unset slot is `0`. Held means the slot’s input has a nonzero raw value, so an analog input at `0.25` in a slot counts as `1`: slots are meant for digital inputs. The value is X `= Right - Left`, Y `= Up - Down`, Z `= Forward - Backward`, scaled to length 1 when its length is above 1. An `Axis2D` Action uses X and Y, an `Axis3D` Action all three. `Forward` and `Backward` are for `Axis3D` only: on an `Axis2D` Action they are an authoring error. Opposite inputs held together cancel: W and S give the zero vector, so the binding is off (§11.10 rule *When an Action is on*).

#### Platform Filtering

When `Platform` is set, the mapping only applies on that platform. Implementations SHOULD resolve platform at load time and discard non-matching mappings. When `Platform` is omitted, the mapping applies universally.

A data set has at most one mapping for a given pair of `ActionSet` and `Platform`, a mapping with no `Platform` counting as its own value. A runtime MUST refuse every mapping of a repeated pair: it does not choose one. A refused mapping does not stop the data set from loading: the runtime reports the mapping and the reason when it loads the data, and uses none of the mappings of that pair.

Multiple mapping files MAY target the same Action Set with different platforms, providing platform-specific defaults:

- `input_mapping_onfoot_pc.yaml` — keyboard + mouse bindings

- `input_mapping_onfoot_gamepad.yaml` — gamepad bindings

#### Rebinding

Bindings with `bIsRebindable: true` (the default) can be changed at runtime, per local player, through the remapping interface (§11.8). Bindings with `bIsRebindable: false` are fixed: `RemapBinding` never changes them, and they MUST NOT appear in the player’s controls settings screen.

### 11.6 Input Modifiers

An Input Modifier is a reusable processing step applied to raw input values as they flow through the mapping pipeline. Modifiers are standalone entities referenced by name — not inline configuration — enabling sharing across mappings and integration with player settings screens.

| Modifier Type | Description |
|----|----|
| DeadZone | Rescales values between `InnerThreshold` and `OuterThreshold` to the range 0 to 1, with `0` at or below `InnerThreshold` and full value at or above `OuterThreshold`; the output is continuous. Shape is `Axial` (per component) or `Radial` (length of the whole vector). See *Vector Values*. |
| Sensitivity | Linear multiplier applied to the value. Per-component multipliers `MultiplierX`, `MultiplierY`, `MultiplierZ`. |
| ResponseCurve | Non-linear response curve. Types: `Linear`, `Exponential` (with `Exponent`), `SCurve`, `Custom` (with explicit `CurvePoints`). |
| AxisInvert | Inverts one or more axes (`InvertX`, `InvertY`). |
| AxisScale | Scales axes by arbitrary factors (`ScaleX`, `ScaleY`, `ScaleZ`). |
| AxisSwizzle | Reorders axes (e.g. `SwizzleOrder: "YXZ"` swaps X and Y). See *Vector Values*. |
| RadialScaling | Normalizes input to a maximum radius, clamping to the unit circle. |
| Normalize | Normalizes the input vector to unit length. |
| TriggerThreshold | Converts an analog value to digital, per component: `sign(c)` when `|c|` is strictly above `PressThreshold`, `0` otherwise. |
| Clamp | Clamps each component between `Min` and `Max`. |
| Custom | Engine-specific implementation via `CalculatorClass`. |

``` yaml
Name: StickDeadzone
Type: DeadZone
Params:
  InnerThreshold: 0.15
  OuterThreshold: 0.95
  DeadZoneShape: Radial
UserConfigurable: true
Metadata:
  DisplayName: Stick Dead Zone
```

#### Parameter Defaults

A parameter that a modifier leaves out takes its default. `InvertX` and `InvertY` default to `false`, and `PressThreshold` to `0.5`. The other defaults change nothing (`InnerThreshold` `0` and `OuterThreshold` `1` change no value of length at most 1): `InnerThreshold` `0`, `OuterThreshold` `1`, `DeadZoneShape` `Axial`, `Multiplier` `1`, `MultiplierX`, `MultiplierY` and `MultiplierZ` the value of `Multiplier`, `CurveType` `Linear`, `Exponent` `1`, `ScaleX`, `ScaleY` and `ScaleZ` `1`, `SwizzleOrder` `XYZ`, `MaxRadius` `1`; `Min` and `Max` bound nothing. A `Custom` curve without `CurvePoints` is linear.

#### One-Component Values

A `Digital` or `Axis1D` binding carries a value of one component. Each modifier applies to it as follows:

- `DeadZone`, `Sensitivity`, `ResponseCurve`, `TriggerThreshold` and `Clamp` apply to the single value. `Sensitivity` uses `Multiplier`.

- `AxisInvert` reads `InvertX`; `AxisScale` reads `ScaleX`.

- `AxisSwizzle` keeps the value when `SwizzleOrder` starts with `X`, and gives `0` otherwise.

- `RadialScaling` clamps the value to the range from `-MaxRadius` to `MaxRadius`.

- `Normalize` gives the sign of the value: `-1`, `0` or `1`.

#### Vector Values

These formulas cover values of one, two and three components. `c` is one component, `v` the whole value, and `m` the Euclidean length of `v` over all its components (two for `Axis2D`, three for `Axis3D`). `sign(0)` is `0`.

- **`DeadZone`.** With `I = InnerThreshold` and `O = OuterThreshold`:

  - `Axial`, for each component, with `a = |c|`: `0` when `a ⇐ I`; `sign(c)` when `a >= O`; otherwise `sign(c) × (a - I) / (O - I)`.

  - `Radial`, on the whole value: the zero vector when `m ⇐ I`; `v / m` when `m >= O`; otherwise `(v / m) × (m - I) / (O - I)`. On a one-component value `Radial` is the same as `Axial`.

  - When `I >= O` there is no middle band: `0` (or the zero vector) when the length is at or below `I`, `sign(c)` (or `v / m`) above it.

- **`Sensitivity`.** X is multiplied by `MultiplierX`, Y by `MultiplierY`, Z by `MultiplierZ`.

- **`ResponseCurve`.** The curve `f` applies to the length and keeps the direction: the output is `v × f(m) / m`, and the zero vector stays zero. On one component this is `sign(c) × f(|c|)`. `Linear`: `f(t) = t`. `Exponential`: `f(t) = t^Exponent`. `SCurve`: `f(t) = u² × (3 - 2u)` with `u = min(t, 1)`; it has no parameter. `Custom`: `CurvePoints` are read in ascending `In`, whatever order they are written in. `f(t)` is the linear interpolation between the two points whose `In` values surround `t`; at or below the first `In` it is the first `Out`, and at or above the last `In` it is the last `Out`. One point makes `f` constant. Each point has both `In` and `Out`, and two points with the same `In` are an authoring error.

- **`Clamp`.** For each component: `min(max(c, Min), Max)`.

- **`TriggerThreshold`.** For each component: `sign(c)` when `|c| > PressThreshold`, otherwise `0`. A stick becomes an eight-way digital pad, and a trigger gives `0` or `1`.

- **`AxisSwizzle`.** Letter `i` of `SwizzleOrder` names the input component that output component `i` takes: `YXZ` gives `(in.Y, in.X, in.Z)`. A letter that names a component the value does not have gives `0`, and a letter beyond the value’s size is ignored. The valid strings are the six orders of `XYZ`, and `XY` and `YX`, the same as `XYZ` and `YXZ`.

#### Pipeline Processing

Modifiers in a binding’s `Modifiers` array are processed in order — the output of each modifier feeds into the next. The pipeline runs every frame for axis-type actions and on input events for digital actions.

A typical gamepad stick pipeline:

1.  Raw stick position → `DeadZone` (eliminate drift) → `RadialScaling` (normalize to unit circle) → processed value reaches the Action.

A typical mouse look pipeline:

1.  Raw mouse delta → `Sensitivity` (user-configurable multiplier) → processed value reaches the Action.

#### User-Configurable Modifiers

When `UserConfigurable` is `true`, the runtime SHOULD expose the modifier’s parameters in the player’s settings screen (e.g. a sensitivity slider, an invert-Y toggle, a dead zone adjustment). The modifier’s `Metadata.DisplayName` provides the label for the settings UI.

### 11.7 Input Buffering

Input buffering allows players to queue inputs during animations or recovery frames. Each local player (§11.9) has one buffer, ordered by arrival. An entry is governed by the `InputBuffer` field of the Action Set its trigger came through: the set that provided the Action when the trigger was made (§11.3). The entry records that set when it is buffered. An Action Set without one, or with `Enabled: false`, does not buffer:

``` typescript
struct InputBufferConfig {
  /** Enable input buffering */
  Enabled: boolean;

  /** Buffer window in seconds */
  BufferWindow: float;

  /** Maximum buffered entries of this set's Actions */
  MaxBufferSize: number;
}
```

When input buffering is enabled for the Action Set that provides an Action:

1.  **What enters the buffer.** A trigger of the Action that comes from an input call, attempts at least one grant (§11.9), and activates none, is buffered, stamped with the tick time of the call and recording the set that provided the Action. A trigger made when a hold completes (§11.10 rule *Hold thresholds*) counts as coming from an input call, the press: it is buffered under the same conditions, stamped with the instant the hold completed. A `WhileHeld` repeat is not buffered. A trigger that matches no grant is not buffered. A trigger that activated something is not buffered.

2.  **Size.** A set’s `MaxBufferSize` bounds the number of entries of that set’s Actions. When an entry would exceed it, the oldest entry of that set is dropped.

3.  **When it drains.** The buffer is drained at each update of the runtime, before the input calls of that update.

4.  **What is kept.** An entry is kept while `now - at < BufferWindow`, with the `BufferWindow` of its recorded set, and while that set is active. Other entries are discarded. An entry whose recorded set stops being active is discarded even if another active set also contains its Action.

5.  **Order and clearing.** Entries are tried in order, oldest first. The first that activates something clears the whole buffer, the entries of every set. Entries that fail stay until they expire.

6.  **A retry is an ordinary attempt.** Trying an entry attempts its grants like the trigger did. It goes through §8.3 like any activation, so a failed retry is a rejected activation, as a failed `WhileHeld` repeat is.

``` typescript
// Called at each update, before the input calls of that update.
// this.InputBuffer: the local player's buffer, ordered by arrival.
function DrainInputBuffer(): void {
  const now = GetTickTime();

  // Keep live entries only
  this.InputBuffer = this.InputBuffer.filter(entry => {
    const set = entry.ActionSet; // recorded when the entry was buffered
    return set.IsActive && now - entry.At < set.InputBuffer.BufferWindow;
  });

  // Oldest first; the first success clears every set's entries
  for (const entry of this.InputBuffer) {
    if (TryActivateAbilitiesByInputID(entry.ActionName)) {
      this.InputBuffer = [];
      return;
    }
  }
  // Failed entries stay until they expire
}
```

Buffered inputs MUST only be processed if the Action Set recorded in their entry is still active when the buffer is drained.

### 11.8 Remapping Support

Input mappings SHOULD be externalizable and modifiable at runtime. Each local player (§11.9) has its own mapper, so two players on one machine can bind differently:

``` typescript
/** How RemapBinding treats bindings of other Actions that use the new input */
enum RemapConflictMode {
  /** Apply the remap and list the conflicts (default) */
  Report,
  /** Each conflicting binding takes the old input in the slot that held the new one */
  Swap,
}

/** Names one binding of one mapping */
struct BindingRef {
  ActionSet: ActionSetName;
  /** The mapping's Platform; absent for the mapping that names no platform */
  Platform?: string;
  /** Position of the binding in the mapping's Bindings as loaded now; not meant to be stored */
  BindingIndex: number;
  /** The slot: an index into Inputs, or a CompositeInputs key */
  Slot: number | "Up" | "Down" | "Left" | "Right" | "Forward" | "Backward";
}

struct RemapResult {
  /** False when the call was refused or matched no rebindable binding */
  Applied: boolean;
  /** Why the call changed nothing, when Applied is false */
  Reason?: "NoMatch" | "ComponentMismatch" | "InvalidInput" | "SwapNotRebindable" | "DuplicateInput";
  /** Slots whose input this call replaced, swapped slots included */
  Changed: BindingRef[];
  /** Slots of other Actions that use the new input (Report), or that were swapped (Swap) */
  Conflicts: BindingRef[];
}

/** One per local player; every call reads and changes that player's bindings only */
interface IInputMapper {
  readonly PlayerIndex: number;

  /** The player's current bindings for an action, remaps included, among the mappings that apply to the current platform */
  GetBindingsForAction(action: ActionName, actionSet?: ActionSetName): Binding[];

  /** Replace oldInput with newInput in every rebindable binding of the action that uses it */
  RemapBinding(
    action: ActionName,
    oldInput: DeviceInput,
    newInput: DeviceInput,
    mode?: RemapConflictMode,   // default Report
    actionSet?: ActionSetName,  // default: every Action Set
  ): RemapResult;

  /** Drop this player's remaps for an action set, in the mappings of every platform */
  ResetToDefaults(actionSet: ActionSetName): void;

  /** Save this player's remaps; where is the title's concern */
  SaveMappings(): void;

  /** Load this player's remaps, replacing the current ones */
  LoadMappings(): void;
}
```

1.  **What a remap changes.** `RemapBinding` replaces `oldInput` with `newInput` in every rebindable binding of the Action that uses `oldInput`, in any slot: an entry of `Inputs` or a slot of `CompositeInputs`. It looks at the mappings that apply to the current platform, the platform’s mapping and the mapping that names no platform (§11.5), in every Action Set, or only in `actionSet` when it is given. A binding with `bIsRebindable: false` that uses `oldInput` is not a match. A call that matches several bindings changes them all: the player means "wherever this Action used this input". A call that matches no rebindable binding changes nothing and returns `Applied: false` with `Reason: "NoMatch"`, and so does a call that names an Action or Action Set the data does not define.

2.  **What `newInput` may be.** `newInput` is a whole `DeviceInput`: a remap may change the `Device`, and `CustomDeviceName` with it, so a keyboard key may become a gamepad button. It MUST be a valid Device Input (§11.4), or the call is refused with `"InvalidInput"`. It MUST report as many components as `oldInput`: a button or a single axis reports one, a stick two, an uncatalogued input what the host declares (§11.4 rule *An uncatalogued input reports what the host declares*). Otherwise the call is refused with `"ComponentMismatch"`. A remap or a swap that would make one binding use the same Device Input in two slots, such as a chord that lists an input twice or a composite with one input in two slots, is refused with `"DuplicateInput"`. A refused call changes nothing.

3.  **One reason.** When several reasons apply, `Reason` is the first of `InvalidInput`, `NoMatch`, `ComponentMismatch`, `SwapNotRebindable`, `DuplicateInput`. `ComponentMismatch` comes after `NoMatch` because only a matched `oldInput` sits in a binding, where its component count is defined.

4.  **Conflicts.** A conflict is a binding of another Action, in the same Action Set and among the same applying mappings, that uses `newInput` in any slot. A chord or axis binding that uses it in one slot counts. A binding of the same Action that already uses `newInput` is not a conflict: it is `"DuplicateInput"` only when the remap would make one binding hold `newInput` twice. With `Report`, the default, the remap applies and `Conflicts` lists them; the title decides whether to warn the player. With `Swap`, each conflicting binding takes `oldInput` in the slot that held `newInput`. With `Swap`, `Conflicts` lists the swapped slots, and they are also in `Changed`. If any conflicting binding has `bIsRebindable: false`, the whole call is refused with `"SwapNotRebindable"` and changes nothing.

5.  **Fixed bindings.** A binding with `bIsRebindable: false` is never changed by `RemapBinding`, and SHOULD NOT be presented in the controls settings UI.

6.  **A changed binding is released, then new.** A binding changed by `RemapBinding`, `ResetToDefaults` or `LoadMappings` turns off, as in rule *A set that stops being active* (§11.10): if it was the last binding of its Action that was on, the Action turns off, `OnReleased` and taps do not trigger, and a `WaitInputRelease` on it completes (§10.8). A hold in progress on that binding is dropped. If its new input is already held, the binding stays off until that input is released, as in rule *A set that becomes active under a held input*; the next press turns it on. Buffered entries are kept (§11.7). A binding of another Action that a `Swap` changes follows this rule like any other changed binding. A binding the call does not change is not affected.

7.  **A saved remap names its slot by content.** A saved remap names its slot by the Action Set, the mapping’s platform (or none), the Action and the authored Device Input of the slot, with the input it was given; it does not name a position. `LoadMappings` applies each saved remap whose slot still exists in the authored mappings, is rebindable, and whose new input is still valid. It drops the others silently and does not fail, and it drops a saved remap that `RemapBinding` would refuse, such as one with `"ComponentMismatch"` or `"DuplicateInput"`. A saved remap for a mapping that does not apply on this platform is kept: it changes nothing here, the next `SaveMappings` writes it back, and `ResetToDefaults` for its set drops it. `BindingRef.BindingIndex` is a position in the mappings as loaded now and is not meant to be stored.

8.  **Remaps belong to the player.** `SaveMappings` and `LoadMappings` save and load the remaps of the mapper’s player. Where they are stored is the title’s concern; they are not GC state and are not saved with it (§14). `ResetToDefaults(actionSet)` drops that player’s remaps for the set, in the mappings of every platform; it takes no platform. `ResetToDefaults` on an Action Set the data does not define does nothing and is not an error, since no remap can exist for it. A title that wants one table for everyone makes the same calls for each player.

### 11.9 Input Routing

The sections above say what a device input becomes. This one says which GC receives it: the "owning GC" of §11.3.

1.  **Local players.** A runtime has zero or more *local players*, numbered from `0`. The number is the player’s `PlayerIndex`. Each device feeds one local player; how devices are assigned to players is the runtime’s concern.

2.  **Controlled GC.** A local player controls at most one GC at a time, and a GC is controlled by at most one local player. A scene placement with `PlayerIndex: n` (§18.2) is the GC that player `n` controls once the scene is loaded. Title code MAY give a player another GC at any time: a respawn, a vehicle, a possessed creature. A world load sets control the same way as a scene load, and it is a change of GC for every player (§14.6). A GC that is destroyed is controlled by nobody: at step 5 of its cleanup (§4.3) its player controls no GC, and rule *A player changes GC* applies. Nothing gives that player another GC; that is title code. Giving a player a GC that no longer exists changes nothing.

3.  **A player changes GC.** When title code gives a player another GC, or takes its GC away, every Action of that player that is on turns off: `OnReleased` and taps do not trigger, and a `WaitInputRelease` on the old GC completes (§10.8). Holds in progress are dropped. The player’s input buffer is cleared, since its entries were meant for the old GC (§11.7). Then the player’s Action Sets are activated from the new GC’s tags (§11.3), and an input already held stays off until it is released (§11.10 rule *A set that becomes active under a held input*). Abilities already active on the old GC are not cancelled: the old GC just receives no more input. Giving a player the GC it already controls changes nothing. A player with no GC still has held inputs: when it gains a GC, they stay off until released, by the same rule.

4.  **What control means.** The Action Sets of a player are activated from the tags of the GC it controls (§11.3). When one of the player’s Actions triggers, that GC attempts to activate each of its grants whose `InputID` names the Action (§4.6), in grant order (§8.1). Every such grant is attempted, whether or not an earlier one activated: an earlier activation can make a later one fail its checks (§8.3), with a cost it can no longer afford or a cooldown tag it now meets. The grants a trigger attempts are fixed when the Action triggers: the GC’s grants bound to the Action at that moment, in grant order. A grant that an earlier attempt of the same trigger removed is still attempted and fails the Granted check (§8.3), and a grant made during the trigger is not attempted by it.

5.  **GCs nobody controls.** A GC that no local player controls receives no input. Its grants MAY still carry an `InputID`: its abilities are activated by code (AI, title logic), so one controller configuration serves a player and a bot.

6.  **Not state.** Which GC a player controls is not GC state. It is not saved (§14), and it says nothing about affiliation (§17.2): a bot on the player’s side is not controlled by the player.

7.  **Networked titles.** `PlayerIndex` numbers the players of one machine. Which machine’s player controls which GC is decided by the title’s session logic; a placement’s `PlayerIndex` is then the default for a single machine.

### 11.10 Input and Time

The sections above describe input per frame. This one fixes how input meets tick time (§9.2), so that two runtimes given the same input calls at the same times reach the same state.

1.  **An input change is an outside call.** A change of a Device Input reaches the runtime as a call, made at the current tick time. Changes are processed in the order of the calls. They are calls made from outside an ability: at one instant they come before the waits, periodic executions and expiries due at it (§9.3 rule 4, §10.7 rule 8).

2.  **When an Action is on.** A binding is on when its value is nonzero after its modifier pipeline (§11.6), or, for a chord, when all of its inputs are, and it is not hidden by a consuming binding (§11.2). A binding with a `HoldThreshold` is on only once its hold has completed (rule *Hold thresholds*). An Action is on when at least one of its bindings is on, among the mappings that apply to its Action Set: the mappings of the current platform together with the mappings that name no platform (§11.5). Several bindings of one Action are alternatives; several `Inputs` of one `Digital` binding are a chord.

3.  **One value per Action.** When several bindings of an Action are on, the Action’s value is the value of one of them: the binding with the highest binding `Priority`, and on a tie the first in the order of rule *One call, several Actions* (the platform’s mapping first, then the mapping that names no platform, bindings in declaration order). Values are never summed. Only bindings of the set that owns the Action count (§11.3). A binding that is off gives no value, whatever its raw input: one that is hidden (§11.2), one still waiting for its release (rules *A set that becomes active under a held input* and *A hidden Action*, and §11.8 rule *A changed binding is released, then new*), and one whose hold has not completed. The Action’s value is the value of a binding that is on, and zero when none is. This holds for axis Actions too.

4.  **Vector inputs.** A change of a Device Input that reports a vector, such as `Gamepad.LeftStick` or `Mouse.Axis`, is one input call that carries all its components. Its component inputs, such as `Gamepad.LeftStick.X` and `Gamepad.LeftStick.Y`, are views of the same value: they change with it, in that one call, so a diagonal move makes no intermediate value and no extra edge. A call may also name a component input; it then changes that component alone.

5.  **Edges.** `OnPressed` triggers when the Action turns on, and `OnReleased` when it turns off. Every edge triggers, in call order: a press and a release delivered between two updates are a press and a release, not nothing.

6.  **One call, several Actions.** When one input call changes several Actions, their edges trigger, and their holds start, in this order: Action Sets in descending `Priority`, then by `Name` in ordinal string order (rule *Equal priority*), and within a set, the mapping of the current platform first, then the mapping that names no platform (§11.5), the bindings of each in their declaration order. A set has at most one mapping of each kind (§11.5), so this order has no tie.

7.  **`WhileHeld`.** A `WhileHeld` Action triggers when it turns on, and then once at each later update of the runtime while it is still on, after the input calls of that update. It and buffered retries (§11.7) are the two triggers whose count depends on the update rate. An ability bound to it is paced by its own cooldown or duration, and it activates again at the first update at or after the instant its requirements pass.

8.  **A set that becomes active under a held input.** When an Action Set becomes active while an input bound to one of its Actions is already held, that Action stays off until the input is released: nothing is triggered, and the next press turns it on. This holds for a binding with a `HoldThreshold` too: the held input starts no hold in that set, since the set never saw its press, and the next press starts one. A player who holds Fire while leaving a vehicle does not fire on foot.

9.  **A set that stops being active.** When an Action Set stops being active, each of its Actions that is on turns off, unless another active set still provides it. `OnReleased` does not trigger, since the player released nothing, but the Action is no longer held: a `WaitInputRelease` on it completes (§10.8).

10. **Buffered retries.** Buffered entries are tried at updates, like `WhileHeld` repeats (§11.7). The update instants are inputs of a run in this respect: a buffered entry activates at the first update at or after the instant its requirements pass, if it has not expired by then.

11. **Hold thresholds.** A binding with a `HoldThreshold` turns on at its press time plus the threshold, if its value stays nonzero after modifiers without interruption until then. The press time is the tick time of the input call that delivered the press (rule *An input change is an outside call*): there is no earlier press instant, so a host that delivers input once per update presses at that update’s tick time. The completion instant is exact: it is processed like a wait due at that instant (§10.7), whatever the update step. Outside calls made at that instant come first (rule *An input change is an outside call*; §17.4 rule *An evaluation is one instant* for a region evaluation’s applications and removals), and the hold completes after them, with the other waits due at that instant. So an input call at that exact instant is processed before the hold: a release in it stops the hold and nothing triggers. A change of the active Action Sets made at that instant is settled before any hold due at it may complete: a hold whose set has stopped being active does not complete. A hold is ordered like a wait that began waiting at its press: among waits and holds due at one instant, it completes in the order they began, two holds in the order of their presses, and holds started by one call in the order of rule *One call, several Actions*. A hold that completes is an edge: the binding turns on at that instant and `OnPressed` triggers then. A binding released earlier never turns on. The hold counts only while the binding is not hidden: being hidden interrupts it, and once hiding ends the input must return to zero first (rule *A hidden Action*).

12. **A hidden Action.** An Action that is on turns off because of hiding when its last binding that was on becomes hidden (§11.2). `OnReleased` does not trigger, since the player released nothing, but the Action is no longer held: a `WaitInputRelease` on it completes (§10.8). A binding that has been hidden stays off after it stops being hidden, until its own value after modifiers, or for a chord the value of every input, has returned to zero; the next press turns it on. So a binding whose input is pressed while it is hidden never turns on for that press. With `Shift+1` consuming: `1` then Shift turns plain `1` off without `OnReleased`; Shift+1 then releasing Shift first does not fire plain `1`.

13. **Several local players.** The input calls of all players keep one order, the order of the calls. Inside one update, what the runtime does per player, the buffer drain and the `WhileHeld` repeats, is done in ascending `PlayerIndex`, each step for all players before the next step. Holds of all players are ordered together, like waits: by due time, then in the order they began (§10.7).

14. **Equal priority.** When two active sets of equal `Priority` contain the same Action, the set whose `Name` comes first in ordinal string order wins for that Action (§11.3 rule 3). Authors SHOULD give such sets different priorities.
