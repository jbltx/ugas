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
- The deploy workflow (`.github/workflows/deploy-site.yml`) downloads each spec release's docs archive and runs `scripts/assemble-site.sh` from the repository root. It extracts the version folders, writes `versions.json` and the archive rows, then runs `build.mjs` on the assembled folder. To assemble locally, pass a folder of `ugas-docs-v<version>.tar.gz` archives, a file of `<version> <date>` lines and an empty output folder. Standalone builds link out to the published version index.
- Winter Frost is the default theme. Choose Noire or System in the appearance menu. The website and Journey share the same browser preference.

## Monorepo integration

The website has its own npm lockfile. It needs no install in the root, [JavaScript](../packages/js/) or [benchmark](../packages/benchmark/) workspaces. Source links in `src/project.js` follow `main`, including the [Unity](../packages/unity/) package path for Package Manager. The Unity manual is hosted separately.

Use `npm install --save-exact @ugas/runtime@<version>` in this directory to adopt a published runtime. The demos and downloadable tests use `runtimeInfo()` for both runtime and schema versions. This lets visitors replay the examples outside the repository. The full spec and archive links follow the spec release independently.

## Journey

Open `/journey/` with WebGL 2 enabled. The sixteen chapters start in an empty sanctuary and build up to a fight with the Sentinel and a free play arena. The homepage uses the original illustrated runner in both palettes. The learning path banner uses stills of the Wanderer rendered in the sanctuary. WebGL loads when you enter Journey.

- Edit a rule before starting each chapter. Use **Retry** to return to the checkpoint and change your setting. Open **Inspect rules** to pause, inspect the YAML and live controller values, or export a ZIP of the definitions, checkpoint, inputs and recent events.
- Tap the ground or use WASD or the arrow keys to move. Select a target by its model or label. The Wanderer walks into range for targeted abilities. Use E to interact, Space to attack, R to heal, Shift to dash, Q for Flame Strike and F for Whirlwind. I opens the inventory and P pauses play. The skill bar provides touch controls as abilities unlock.
- The chapter counter opens the chapter menu. You can try any chapter with your chosen rules. Green numbers track completed chapters. **Start over** clears progress and settings after confirmation.
- The browser saves the theme, chapter, rules and recorded actions locally under `ugas.ember.journey.1`. A reload pauses active battles. Sessions longer than ten minutes resume at the chapter checkpoint. Recovery supplies a practice wound if the duel left the hero unharmed. Practice and major encounters refresh health and mana. Each free play encounter also restocks elixirs.

`src/quest/definitions.js` builds the same YAML used by the inspector, export and UGAS loader. `src/quest/session.js` runs the controllers together at 30 ticks per second. UGAS resolves attribute values, tags, costs, cooldowns, grants, range checks and effects. The website owns input, movement, inventory, enemy decisions and checkpoints. Replays feed the recorded inputs back into a fresh session. `src/quest/stage.js` renders the result using the same scene and animations as the art review.

## Docs

- `/docs/` groups the 16 playable chapters into four parts. The lessons use the same default definitions as the game. Open a YAML example, copy it, or follow the schema link.
- `/docs/reference/` connects the concepts to those examples. The sidebar searches chapters, reference topics, guides and runtime documentation. Press / or Cmd/Ctrl + K for site search.
- A chapter link such as `/journey/?chapter=11` starts Recovery at its checkpoint, keeping the chosen settings and completed chapters. A link to your current chapter resumes the saved session. Docs in the game opens the corresponding lesson.
- `/agents/` provides a prompt and a downloadable, graded Haste test. Extract `/agents/haste.zip` and follow its README. The example uses chapter four’s actual entities. The game’s ZIP records host inputs for Journey replay. The agent ZIP contains an independent scenario for the runtime grader.
- `/libraries/` covers JavaScript and Unity. `/manuals/` redirects to the learning path for existing bookmarks.

## Journey art review

The standalone build serves the Ember Sanctum art review at `/journey/art/` and its concept sheet at `/assets/sanctum/concepts.webp`. This view covers the visual direction and animation loops. The art review pages are excluded from release builds.

Switch between Empty and Awakened under World. Hero and Enemies show the individual poses, Relics rotates the equipment and props, and Magic demonstrates the three effects. Drag to orbit, pinch or scroll to zoom, and use the focus button to reset. With keyboard focus on the scene, use arrows, plus, minus, Home and Space. The link preserves the palette, view, subject and selected animation.

The preview uses local assets in `art/sanctum`. Unity AI generated the following sources for this review.

- GPT Image 2.6 Flare created the character, prop and environment concepts, mountain backdrops and spell seal. Ideogram V4 Tiling supplied the slate surface.
- Meshy 7.5 built the four humanoid meshes. Uthana generated their rigs and the Wanderer's six motion clips. The scene retargets shared clips to each enemy using the bind rotations and leg lengths. Restoration uses a dedicated self-heal motion with light anchored to the Wanderer's chest.
- Meshy T3 generated the arch, beacon, coffer, sword, elixir, fir, cliff and quartz. The preview scales each prop from its bounds. The meshes are for display and have not been prepared for collision.

Three.js supplies the masonry, banners, lighting, weather, material changes and timed spell effects. The web copies use resized, embedded textures. Generation originals and receipts stay under the ignored `UnityCliGeneratedAssets/` directory. No generator credentials or services are needed to run the preview.

## Review the Three.js scenes

Local and PR preview builds include [the scene review](http://localhost:8080/review/). A release build omits this page. Use **Winter Frost** or **Noire** to set the palette for the comparisons and playable demos. Each row pairs the original artwork with a WebGL 2 canvas at the same aspect ratio. Click the artwork to inspect it at full size.

Use **Play**, scrub in seconds or select a moment under the artwork. **Replay inputs** shows the commands and UGAS values at the selected time. **Play demo** opens that game on the homepage with the selected palette.

In Red Mesa, select **Mud drift**, **Brake** or **Asphalt drift** to compare the tire tracks and spray. The car keeps the last eight metres of wheel travel. Each wheel leaves a patterned track in slush and deposits rubber under braking or slip on asphalt. The replay reconstructs spray from the same wheel positions and timestamps, so rewinding shows the same droplets and tracks.

### Model sources

The eleven self-contained GLBs in `static/scenes/models/` were generated with the Unity AI CLI from crops of the approved UGAS artwork. GPT Image 2.6 Flare produced isolated reference images. The published files contain the edited geometry and embedded PBR maps. Local source generations and CLI receipts live under the ignored `UnityCliGeneratedAssets/` folder.

| Scene | Models | Animation |
| --- | --- | --- |
| Phase Dash | Meshy 7.5 android with a Meshy biped rig, Meshy T3 eyebot | A 60 fps Uthana Text to Motion 3.0 take supplies the idle, crouch, airborne dash, landing and recovery. Three.js retimes the take for contact at 0.92 s and corrects the boots against the stage floor. The eyebot follows the dash result. |
| Red Mesa | Tripo P2 coupe | The body and four wheels have independent pivots. Steering, suspension, tire rotation and lights follow the driving state. A level chase camera follows travel direction with damping, keeping body slip visible during a drift. |
| Iron Pass | Meshy T3 headquarters, depot, extractor, platform, scout, crawler, hauler and walker | The four walker legs have separate pivots. The replay clock controls construction, vehicle positions and lights. |

`src/scenes/assets.js` applies each palette to the same mesh. Terrain, distant architecture and the perimeter are illustrated. The scarf, gantries, rotating machinery, and particles use custom geometry. The visual paths in `src/scenes/motion.js` sample the replay clock. Iron Pass uses a separate UGAS controller group in `src/scenes/pass-replay.js` to mark convoy units in each pulse area. Only the presentation uses those tags. Vehicle removal is visual, and the commander record still measures income, costs and readiness.

## Play the four demos

Start at `/#demos`. Each illustration stays in place until the first WebGL 2 frame is ready. The first interaction loads just that scene. A reset during loading cancels the pending action. Reduced motion skips the crossfade. `src/stages.js` mounts the WebGL renderer and loads the requested scene from `src/scenes/`. The scenes combine articulated geometric models, studio reflections, and illustrated backgrounds derived from the Winter Frost and Noire posters. Switching themes changes the lighting, materials and scenery without restarting a run. The same gameplay functions in `src/scenarios.js` run in a browser and under Node with the published UGAS runtime.

1. **Action** — Set damage to 20 and press Dash or Space. The drone survives with 20 Health. Copy the effect as YAML or reset to the original hit.
2. **Racing** — Drive with WASD, arrow keys or the touch controls. Hold Shift while steering to drift. On touchscreens, hold Drift and a direction together. Switch from mud to asphalt to see grip change from 0.44 to 1.10. UGAS keeps the sport tire upgrade active as it applies or removes the terrain modifier.
3. **Puzzle** — Step through two swaps and a cascade to score 100, 200 and 600 points. Play a new board with taps or arrows and Enter. The host finds matches and refills the board from a fixed sequence. The runtime tracks the move budget, combo timer, cascade and score.
4. **Strategy** — Scrub to 32 seconds and switch build orders. The runtime processes income, costs and timed effects in one-second steps. Building first finishes both defenses at 30 seconds. Training first delays the turret to 35. The replay check reruns the orders and compares the full sequence of observations.

### Rendering quality

Journey and the demos measure frame intervals while animating. The initial render uses at most 2.6 million pixels. Sustained slow frames lower the resolution, and five consecutive measurement windows under 21 ms restore one level. The demos also reduce shadow size and disable the finishing pass at low quality. Picking coordinates and UGAS simulation steps stay independent of the render resolution.

## Published benchmarks

The [benchmark project](../packages/benchmark/) owns the results: the records, the publication rules, the numbers, how each number is written and the words around them. The website depends on it, never the reverse. `build.mjs` imports its library, `packages/benchmark/src/site/index.ts`, straight from the monorepo folder. The Node resolution hook in `benchmark-deps.mjs` lets that code use the website's installed dependencies, so no second install is needed.

- Each build calls `buildReport` on `packages/benchmark/published`, empty allowed and never as a preview. Even a docs preview goes through the publication gate. A refusal fails the build.
- The library renders the report under `/benchmarks/report/`. `src/report.js` gives it the website as a layout: the same header, footer, font and theme menu as every other page. A report page has no `<base>`, because the links in its content are relative to the page. The site's own links get the path back to the root instead.
- `src/report.css` sets the colours the report reads. Neutral colours and the accent are the site's theme variables. The status and chart colours have one value for Winter Frost and one for Noire. The report's own style sheet holds no palette here, and every rule in it applies inside `.bench` only.
- Report pages carry a content security policy that allows files of this site only. Text from a run can never become a script or a style.
- The homepage and `/benchmarks/` are built from the same report. `src/benchmarks.js` places the library's leaderboard and text and formats no number. The homepage shows at most four configurations in the compact form. `/benchmarks/` shows the full leaderboard, with a square for each run that links into the report.

With no records, `/benchmarks/` and the report say that no result is published yet, and the homepage skips the section. A standalone copy of the website without the benchmark workspace builds the same way and shows the empty state. It has no report.

The website has no Markdown pipeline, so Methodology still links to the benchmark README on GitHub. The rules the numbers follow are printed under the leaderboard.

To preview real results, put `<batch>.tar.gz` archives in `packages/benchmark/published/` (they are ignored by git) and build.

## Checks before release

Run the tests and build. Check the homepage and all four demos in both themes. Open Journey, change a setting, reload and continue. Try a chapter from Docs and return to the same lesson from the game. Verify the inventory with the network offline after the scene loads. Check site search at phone width. Validate the downloaded Haste entities and run the included checker. Inspect the benchmark report or its empty state and verify the version archive.

The original scene illustrations in `static/` were generated for this website. Fonts and icons are packaged locally with licenses.
