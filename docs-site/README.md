# UGAS website

Use Node 24 or newer. From the repository root, run the following commands to build and serve the static site.

```sh
cd docs-site
npm ci --ignore-scripts
npm test
npm run build
python3 -m http.server 8080 --directory dist
```

Visit http://localhost:8080/. Navigation uses directory indexes and a relative base so the entire build can also live under a preview path. No API keys, remote fonts, telemetry or model calls are required.

- The PR deployment opens the website at `/`. The preview build (`npm run build -- --preview`) points Full spec and search to `/spec/`, where CI places the complete generated specification.
- The release workflow runs `scripts/build-landing-page.sh` from the repository root. Its version index, latest release selection and archive rows feed `build.mjs`, which writes only site-owned paths into the docs checkout. Standalone builds link out to the published version index.
- The site defaults to light. Theme, duration and heist choices are saved in browser storage. Use the appearance menu for dark and system modes.

## Monorepo integration

The website has its own npm lockfile. It needs no install in the root, [JavaScript](../packages/js/) or [benchmark](../packages/benchmark/) workspaces. Source links in `src/project.js` follow `main`, including the [Unity](../packages/unity/) package path for Package Manager. The Unity manual is hosted separately.

Use `npm install --save-exact @ugas/runtime@<version>` in this directory to adopt a published runtime. The demos and downloadable tests use `runtimeInfo()` for both runtime and schema versions. This lets visitors replay the examples outside the repository. The full spec and archive links follow the spec release independently.

## Review the Three.js scenes

Local and PR preview builds include [the scene review](http://localhost:8080/review/). A release build omits this page. Use **Winter Frost** or **Noire** to set the palette for the comparisons and playable demos. Each row pairs the original artwork with a WebGL 2 canvas at the same aspect ratio. Click the artwork to inspect it at full size.

Use **Play**, scrub in seconds or select a moment underneath the artwork. **Replay inputs** shows the commands and UGAS values at the selected time. The playable demos show your own controls. **Reset pose** returns to the standing idle, the start of the rally, the last worked match or second 25 of the build-first replay. **Play demo** opens the corresponding game on the homepage using the current palette. Phase Dash keeps the damage choice and starts at idle. Red Mesa pauses the car at the selected point so you can take the wheel. Gem Grove opens a fresh playable board for the worked swaps. Iron Pass keeps the selected order and replay time. Steering in the review replays a script of driving inputs through the same controls and grip modifiers as the game. The puzzle and outpost depict actual runtime states, so pieces and unit counts can differ from the illustrations.

The renderer combines custom geometry with illustrated scenery in `static/scenes/`. Each backdrop also supplies the scenery reflected by the scene’s materials. An HDR lighting rig, shadows, surface shaders and a final color pass bring the foreground and backdrop together.

In Red Mesa, select **Mud drift**, **Brake** or **Asphalt drift** to compare the tire tracks and spray. The car keeps the last eight metres of wheel travel. Each wheel leaves a patterned track in slush and deposits rubber under braking or slip on asphalt. The replay reconstructs spray from the same wheel positions and timestamps, so rewinding shows the same droplets and tracks.

### Model sources

The eleven self-contained GLBs in `static/scenes/models/` were generated with the Unity AI CLI from crops of the approved UGAS artwork. GPT Image 2.6 Flare produced isolated reference images. The published files contain the edited geometry and embedded PBR maps. Local source generations and CLI receipts live under the ignored `UnityCliGeneratedAssets/` folder.

| Scene | Models | Animation |
| --- | --- | --- |
| Phase Dash | Meshy 7.5 android with a Meshy biped rig, Meshy T3 eyebot | A 60 fps Uthana Text to Motion 3.0 take supplies the idle, crouch, airborne dash, landing and recovery. Three.js retimes the take for contact at 0.92 s and corrects the boots against the stage floor. The eyebot follows the dash result. |
| Red Mesa | Tripo P2 coupe | The body and four wheels have independent pivots. Steering, suspension, tire rotation and lights follow the driving state. A level chase camera follows travel direction with damping, keeping body slip visible during a drift. |
| Iron Pass | Meshy T3 headquarters, depot, extractor, platform, scout, crawler, hauler and walker | The four walker legs have separate pivots. The replay clock controls construction, vehicle positions and lights. |

`src/scenes/assets.js` applies each palette to the same mesh. Terrain, distant architecture and the perimeter are illustrated. The scarf, gantries, rotating machinery, road and particles use custom geometry. The visual paths in `src/scenes/motion.js` sample the replay clock. Iron Pass uses a separate UGAS controller group in `src/scenes/pass-replay.js` to mark convoy units in each pulse area. Only the presentation uses those tags. Vehicle removal is visual, and the commander record still measures income, costs and readiness.

## Play the four demos

Start at `/#journey`. Each illustration stays in place until the first WebGL 2 frame is ready. The first interaction loads just that scene. A reset during loading cancels the pending action. Reduced motion skips the crossfade. `src/stages.js` mounts the WebGL renderer and loads the requested scene from `src/scenes/`. The scenes combine articulated geometric models, studio reflections, and illustrated backgrounds derived from the Winter Frost and Noire posters. Switching themes changes the lighting, materials and scenery without restarting a run. The same gameplay functions in `src/scenarios.js` run in a browser and under Node with the published UGAS runtime.

1. **Action** — Set damage to 20 and press Dash or Space. The drone survives with 20 Health. Copy the effect as YAML or reset to the original hit.
2. **Racing** — Drive with WASD, arrow keys or the touch controls. Switch from mud to asphalt and check that grip changes from 0.44 to 1.10. UGAS applies the tire and terrain modifiers. The assisted drive opens at 86 km/h. Using the throttle or brake hands speed control to the player, so releasing the throttle lets the car coast. Hold Shift while steering to slide. On touchscreens, hold Drift with a direction and use Gas or Brake to control speed. The host uses the grip and speed limit from UGAS to bound acceleration, braking and cornering. The chase camera and road follow the car’s travel, and steering changes the lane relative to an assisted racing line.
3. **Puzzle** — Step through two swaps and a cascade to score 100, 200 and 600 points. Play a new board with taps or arrows and Enter. The host finds matches and refills the board from a fixed sequence. The runtime tracks the move budget, combo timer, cascade and score.
4. **Strategy** — Scrub to 32 seconds and switch build orders. The runtime processes income, costs and timed effects in one-second steps. Building first finishes both defenses at 30 seconds. Training first delays the turret to 35. The replay check reruns the orders and compares the full sequence of observations.

### Rendering quality

Each game measures its own frame intervals during animation. The initial render uses up to twice the CSS resolution per axis and at most 2.6 million pixels. If the average frame takes more than 32 ms over 24 frames, the renderer reduces resolution, shadow size and wet-road reflection size. The lowest setting skips the final grain and highlight pass. Five consecutive windows under 21 ms restore one level. Figure sizes, picking coordinates, animation clocks and UGAS values stay independent of the render resolution.

## Targeting playground

**Playground → Benchmark a targeting change on 49 shots** opens the Three.js board at `/playground/targeting/`. Old `/#pulse` links redirect there. One board and 49 fixed aim points make a repeatable targeting benchmark. UGAS resolves the marked pieces using the positions and tags in `src/pulse.js`. The renderer in `src/arena.js` and `src/models.js` animates those results. Devices without WebGL2 get a playable overhead map. Drag or tap the board, or focus it and use the arrow keys and Enter.

The board, live YAML, replay history and downloads share one playtest area. Change **Targets** or **Radius** to test the new rule. Select a history row to replay that version at your current aim point. The **Schema** link opens the gameplay effect schema for the pinned runtime.

The browser saves the last twelve rule edits and their timestamps locally. It recomputes the scores when you return. A shot counts as friendly fire when it hits at least one white piece. A clean shot hits all five red pieces and no white ones. CSV exports include both counts and the total red hits over all aim points. These are exhaustive test inputs for this board, not player telemetry.

Each trial resets the controllers. The playtest ZIP contains the effect, tag registry, placements, observations, pinned dependencies and a Node runner. It uses the same resolution function as the site. The test checks the marked IDs and outcomes, independently of rendering. The animation runs locally and makes no calls to an agent.

`src/rules.js` constructs the timed gameplay effect for the live demos and the exported agent fixture. The runtime drives current Speed. The host illustrates it with racing lights, conveyor motion and pinball physics.

## Published benchmarks

The [benchmark project](../packages/benchmark/published/) owns the records and publication rules. Each site build in the repository runs its site CLI on `packages/benchmark/published` with `--allow-empty`. Even a docs preview uses the publication gate. A refusal fails the build. The Node resolution hook in `benchmark-deps.mjs` lets the CLI use the site's installed dependencies.

With no records, `/benchmarks/` links to the methodology and shows an empty state. The homepage skips the table. On the first site build with published results, the homepage shows up to four configurations in report order. The benchmarks page lists them all and links to the generated report and JSON at `/benchmarks/report/`. A standalone copy without the benchmark workspace renders the empty state.

## The Impossible Heist

Open `/playground/heist/`. Get the vault across three districts before the heat meter reaches four. Choose a road with A or B and a move with 1–3. Space starts the leg. In Manual, press Space again to deploy the field. An in-range cast in the final second earns 20 extra cover. The camera button cycles between the harbor, overhead and follow views. The overhead fallback also works without WebGL2.

- **Getaway** lets you change a field’s duration and radius, inspect its YAML and see the current UGAS world snapshot. Each leg stops at the next decision. Rewind keeps the same driver and all earlier decisions.
- **Futures** compares both routes and all three moves at a selected fork. Each option runs the full plan against drivers 1001–1100. Average take includes zero for each loss.
- **Trials** uses drivers 1–100. Pin a plan, edit a leg and inspect a driver to compare the first difference. Scrub through a replay or branch from a leg. JSON downloads include the UGAS scene and effects, runtime and schema versions, ruleset, seed, plan, observations and comparison.
- **Casebook** records the last 20 player runs and the best escape for each of eight routes. Trials and replays never add to the record. The browser stores the inputs locally under `ugas.harbor-2`. The old single-checkpoint plan has a separate key.

`src/simulation.js` uses the published runtime’s `loadGame` and `createWorld` to run the same scene for play, replay and forecasts. The host supplies the truck pose and seeded checkpoint inputs. UGAS effects control Range, Cover, Focus, Heat and Loot. Trigger times use tenths of a second from the start of each leg. Playback processes events at their recorded times independently of frame rate. Bump the ruleset identifier when changing the scoring rules or driver generation.

`src/harbor.js` renders the truck pose and gameplay cues from the runtime’s `ViewerPort` in Three.js. The heist has its own browser entry point and builds independently of the monorepo’s React viewer.

## Checks before review

Fire at D4. Switch to Red only and check that shots hitting white drop from 47 to zero. Widen the radius to 4 and check for 12 clean shots. Replay the original at the same square, inspect the history, export CSV and verify the selected edit with the downloaded runner. From Docs, open the Agent guide, copy the prompt, change the duration and run the downloaded case. In Manuals, try a one-second boost and switch objects. Open Benchmarks and check the published report or the empty state. Check the navigation and tap targets at narrow widths.

In a fresh browser, the initial heist plan forecasts 60 escapes and records 68 in Trials. Driver 001 earns $90,000. Driver 003 gets caught on the third leg. Replay a saved run, branch from the second leg and compare it with a pinned plan. Reload to confirm the Casebook survived.

The original scene illustrations in `static/` were generated for this website. Fonts and icons are packaged locally with licenses.
