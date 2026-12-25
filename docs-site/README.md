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
- The site defaults to dark. Theme, duration and heist choices are saved in browser storage. Use the appearance menu for light and system modes. The motion button pauses decorative motion, and the scenes respect reduced motion.

## Monorepo integration

The website has its own npm lockfile. It needs no install in the root, [JavaScript](../packages/js/) or [benchmark](../packages/benchmark/) workspaces. Source links in `src/project.js` follow `main`, including the [Unity](../packages/unity/) package path for Package Manager. The Unity manual is hosted separately.

Use `npm install --save-exact @ugas/runtime@<version>` in this directory to adopt a published runtime. The demos and downloadable tests use `runtimeInfo()` for both runtime and schema versions. This lets visitors replay the examples outside the repository. The full spec and archive links follow the spec release independently.

## What runs

The homepage opens with an illustrated racetrack and chessboard. **Try a rule** goes to the live Three.js playground at `/#pulse`, which uses the published UGAS runtime. The game layouts in `src/pulse.js` give objects positions and color tags. UGAS resolves the area effect at the chosen origin. The three games in `src/arena.js` and `src/models.js` interpret the marked IDs as ejection, lifting or warp. `src/home.js` connects the scene, range control, targeting rule and trial maps. Devices without WebGL2 get a playable overhead map with identical rules. Drag or tap the board, or focus it and use the arrow keys and Enter.

Each trial resets the controllers. The playtest ZIP contains the effect, tag registry, placements, observations, pinned dependencies and a Node runner. It uses the same resolution function as the site. The test checks the marked IDs and outcomes, independently of rendering. The animation runs locally and makes no calls to an agent.

`src/rules.js` constructs the timed gameplay effect for the live demos and the exported agent fixture. The runtime drives current Speed. The host illustrates it with racing lights, conveyor motion and pinball physics.

`src/simulation.js` computes heist coverage from a UGAS Range modifier. The host resolves detection, countermeasures and watchdog risk using integer seeds. The local forecast uses drivers 1001–1100 and Trials uses 1–100. Each approach has a fixed travel time relative to its trigger. The exported JSON includes the ruleset, runtime, plan, comparison and observations. Animation timing has no effect on the results. Bump the ruleset identifier if driver generation or detection rules change.

`src/benchmarks.js` contains only fictional example scores, explicitly labeled on the page and in exports. Do not present these as benchmark records. The benchmark project owns publication and methodology.

## Checks before review

Fire at the center, spare white by choosing Red only and try the same rule on the two other layouts. Inspect the 147 trials, replay a square and run the exported check. From Docs, open the Agent guide, copy the prompt, change the duration and run the downloaded case. In Manuals, try a one-second boost and switch objects. On the board, assign a card to a sensor by dragging or selecting each in turn. Compare two moves, pin a plan, change its duration, inspect a failed driver and replay. On the model comparison, switch themes while filtering tasks. Check the navigation and tap targets at narrow widths.

The original scene illustrations in `static/` were generated for this website. Fonts and icons are packaged locally with licenses.
