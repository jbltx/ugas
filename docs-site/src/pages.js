import { readFileSync } from 'node:fs'
import { objects, version, installRuntime } from './rules.js'
import {
  github,
  js,
  viewerGuide,
  playDocs,
  unity,
  unityInstall,
  unityManual,
  benchmark,
  benchmarkGuide,
  skills,
  consumerGuide,
  specPackage,
} from './project.js'

const docs = 'https://ugas.jbltx.com/'
const spec = '%%SPEC_BASE%%'
const ref = docs + version + '/'
export const icon = (name) =>
  readFileSync(new URL(`../node_modules/lucide-static/icons/${name}.svg`, import.meta.url), 'utf8').replace(
    '<svg',
    '<svg aria-hidden="true"',
  )
const externalArrow = icon('arrow-up-right')
const link = (href, text, style = 'link') =>
  `<a class="${style}" href="${href}">${text.replace('↗', externalArrow)}</a>`
const dot = '<span class="red">.</span>'
const button = (action, label, style = 'link') =>
  `<button class="${style}" data-action="${action}">${label}</button>`
const logo = '<a href="./" class="logo" aria-label="UGAS home">UGAS</a>'
const yaml = button('yaml', '{ } &nbsp; View YAML')
const download = button('download', icon('download') + ' Download test case')
const adjust = `<div class="stepper"><button data-step="-1" aria-label="Shorter duration">−</button><output data-seconds>4 s</output><button data-step="1" aria-label="Longer duration">+</button></div>`
const artwork = `<div class="worlds">
  <img src="assets/worlds.webp" alt="A racing car, an industrial conveyor and a pinball table" width="1254" height="1254" fetchpriority="high">
  <canvas width="1254" height="1254" aria-hidden="true"></canvas>
</div>`

export function masthead(active) {
  const item = (key, title) =>
    `<a href="${key}/" ${active === key || (key === 'playground' && active === 'heist') ? 'aria-current="page"' : ''}>${title}</a>`
  const nav = `${item('playground', 'Playground')}
    <details class="doc-menu">
      <summary>Docs ${icon('chevron-down')}</summary>
      <div>${item('manuals', 'Manuals')}${item('agents', 'Agent guide')}${link(spec, 'Full spec ' + icon('arrow-up-right'), 'plain')}</div>
    </details>
    ${item('libraries', 'Libraries')}${item('benchmarks', 'Benchmarks')}`
  return `<header id="top"><a href="${active === 'home' ? './' : active === 'heist' ? 'playground/heist/' : active + '/'}#main" class="skip">Skip to content</a>
    ${logo}<nav id="nav" aria-label="Main">${nav}<a href="${github}" class="mobile">GitHub ${icon('arrow-up-right')}</a></nav>
    <div class="actions">
      <button class="icon" data-action="search" aria-label="Search" title="Search (/)">${icon('search')}</button>
      <button class="icon" popovertarget="themes" aria-label="Appearance" title="Appearance">${icon('sun')}${icon('moon')}</button>
      <div popover id="themes">${['dark', 'light', 'system'].map((t, i) => `<button data-theme-choice="${t}">${icon(['moon', 'sun', 'monitor'][i])}${t}</button>`).join('')}</div>
      <a aria-label="GitHub" class="icon gh" href="${github}"><svg width="22" height="22" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.54 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02-.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.2c0 .21.15.46.55.38A8.01 8.01 0 0 0 8 0Z"/></svg></a>
      <button class="icon mobile" id="menu" aria-controls="nav" aria-expanded="false" aria-label="Menu">${icon('menu')}</button>
    </div></header>`
}
export function footer(archive) {
  return `<footer>${
    archive
      ? `<details id="versions"><summary>Versions &amp; schemas <span class="muted">%%LATEST_VERSION%%</span></summary>
   ${archive.includes('VERSION_ROWS') ? link(docs + 'versions.json', 'Published version index') : archive}</details>`
      : ''
  }
   <div class="between">${logo}<div class="row">${link(docs + 'llms.txt', 'llms.txt')}${link(spec + 'SPEC.md', 'Markdown')}${link(spec + 'genres/index.html', 'Genre packs')}${link('./#versions', 'Versions')}${link(github, 'GitHub ↗')}</div></div></footer>`
}
function home() {
  return `<section class="hero">
    <div class="hero-copy">
      <div class="kicker">Universal Gameplay Ability System</div>
      <h1>Gameplay<br> as data${dot}</h1>
      <p>UGAS is an open standard for defining gameplay in data. Replay the same inputs, measure balance changes, and let AI agents test each build.</p>
      <div class="row">${link('./#pulse', 'Run a playtest ' + icon('arrow-right'), 'btn')}${link(spec, 'Read the spec ' + icon('arrow-up-right'), 'plain')}</div>
    </div>
    <img class="circuit" src="assets/circuit.webp" width="1254" height="1254" alt="A red sports car on a racetrack that folds into a chessboard" fetchpriority="high">
  </section>
  <section id="pulse" class="wrap" tabindex="-1" aria-labelledby="playtest-title">
    <div class="playtest-intro" id="why">
      <h2 id="playtest-title">Can you fix friendly fire?</h2>
      <p>Edit the targeting rule. UGAS replays all 49 shots from the same board.</p>
    </div>
    <div class="playtest-board">
      <div class="arena-header">
        <div class="tabs" role="group" aria-label="Replay a rule version">
          <button data-pulse="original" aria-pressed="true">Original</button>
          <button data-pulse="edited" aria-pressed="false" hidden>Your edit</button>
        </div>
        <button data-pulse="sweep" class="plain">${icon('grid-3x3')} Shot map</button>
        <button class="icon" data-pulse="reset" aria-label="Return to the original center shot" title="Return to the original center shot">${icon('rotate-ccw')}</button>
      </div>
      <div class="aim-zone">
        <div id="arena" tabindex="0" role="button" aria-label="Aim the pulse with arrow keys and press Enter to fire">
          <canvas aria-hidden="true"></canvas>
          <noscript>Enable JavaScript to play. Try a change to the targeting rule and replay the same shots.</noscript>
        </div>
        <div class="aim-hint">${icon('crosshair')} <span id="progress" aria-live="polite">Aim D4</span></div>
        <button class="icon pulse-motion" data-pulse="motion" aria-label="Pause ambient motion">${icon('pause')}${icon('play')}</button>
      </div>
      <div class="arena-status" role="status"><strong id="objective">Clear all five reds. Spare white.</strong><button id="advice" class="link" hidden></button></div>
      <div class="rule-controls">
        <div class="target-filter" role="group" aria-labelledby="filter-name">
          <span id="filter-name" class="kicker">Targets</span>
          <div><button data-filter-red="no" aria-pressed="true">All</button><button data-filter-red="yes" aria-pressed="false">Red only</button></div>
        </div>
        <label class="radius"><span class="kicker">Radius <output id="reach" for="range">2.5</output></span>
          <input type="range" aria-label="Pulse radius" id="range" min="1" max="4" step=".5" value="2.5"></label>
        <button id="cast" class="btn" data-pulse="fire">${icon('crosshair')} <span>Fire pulse</span></button>
      </div>
    </div>
    <div class="playtest-data">
      <div class="file-panel">
        <div class="between">
          <h3>Pulse.yaml</h3>
          <a class="plain" href="${ref}schemas/gameplay_effect.json" target="_blank" rel="noopener">Schema ${externalArrow}</a>
          <button class="plain" data-pulse="copy" aria-label="Copy YAML">${icon('copy')} Copy</button>
        </div>
        <pre id="live-rule" aria-label="Live targeting rule"></pre>
      </div>
      <div class="run-panel" role="group" aria-label="Select a version to replay the same shot">
        <div class="between">
          <h3><span>Playtest </span>History</h3>
          <button class="plain" data-pulse="csv" title="Export the last 12 edits saved in this browser">${icon('download')} CSV</button>
        </div>
        <div class="run-row run-heading"><span>Version</span><span>Hit white</span><span>Clean</span></div>
        <div id="run-list"></div>
        <p id="impact" role="status"></p>
      </div>
    </div>
    <div class="playtest-tools">
      <button class="plain" data-pulse="brief">${icon('copy')} Copy agent brief</button>
      <button class="plain" data-pulse="pack">${icon('download')} Download test</button>
    </div>
  </section>
  <section class="heist-tease"><div class="wrap"><div class="kicker">Playground / The Impossible Heist</div><h2 class="display">Steal the vault${dot}</h2>
    <p>Drive the vault across three districts. Pick a route, rewind a turn and test your getaway with 100 drivers.</p>
    ${link('playground/heist/', 'Enter the heist ' + icon('arrow-right'), 'btn')}</div></section>
  <section class="wrap story" id="agents"><div class="kicker">Deterministic playtesting</div><h2 class="display">Can an agent reproduce it<span class="red">?</span></h2>
    <p class="lead">Give an agent the rule, the starting board and the 49 expected outcomes. It can verify the replay without graphics, then tune the radius and report the first square where the result changes.</p>
    <div class="row">${link('agents/', 'Read the agent guide ' + icon('arrow-right'), 'btn')}${link('benchmarks/', 'Model benchmarks')}</div></section>`
}

const lessons = [
  [
    'attributes',
    'Attributes',
    '5',
    'Give an object a number that can change. Speed starts at its base value. A modifier changes its current value while the base stays put.',
  ],
  [
    'tags',
    'Tags',
    '7',
    'A tag is a named fact. A racing game could give a car State.Overheated and use that tag to block a boost. Names are hierarchical, so plan their shared prefixes.',
  ],
  [
    'abilities',
    'Abilities',
    '8',
    'An ability describes an action. Check the owner’s tags, pay a cost, then apply the effect. The example above applies SpeedBoost directly so you can focus on expiry.',
  ],
  [
    'controllers',
    'Controllers',
    '4',
    'Give each object its own controller. It holds attributes, active effects and tags. Two conveyors can share the same definition while their boost timers run independently.',
  ],
  [
    'playtests',
    'Playtests',
    '9',
    'Change the expected speed from 10 to 9 in scenario.json. Run node check.mjs and find the failed observation. Restore 10 and rerun the test from a fresh controller.',
  ],
  [
    'replay',
    'Replay',
    '9',
    'Keep the original entities, initial state and timed inputs together. Replay the same steps on a fresh controller. Compare the first speed observation that differs, even when the final values match.',
  ],
]
const specId = {
  4: 'gameplay_controller_gc',
  5: 'attributes',
  7: 'gameplay_tags',
  8: 'gameplay_abilities',
  9: 'gameplay_effects',
}
function manuals() {
  return `<article class="guide wrap">
    <h1 id="effects">Make a rule expire${dot}</h1><p class="intro">Double the speed for <span data-seconds>4 s</span>. What happens when the effect ends?</p>
    <div class="tabs">${objects.map((o, i) => link('manuals/?object=' + i, o.label, 'object-tab')).join('')}</div>
    <div class="lab">
      <div class="lab-tools"><div class="kicker">Duration</div>${adjust}${button('boost', 'Boost belt', 'btn boost')}${yaml}</div>
      <div class="closeup">${artwork}<b class="meter">5 m/s</b><button class="icon pause" data-action="motion" aria-label="Pause motion">${icon('pause')}${icon('play')}</button></div>
    </div>
    <h2>What changed?</h2><p id="observed">The multiplier expires after 4 seconds. The belt returns to 5 m/s.</p>
    <div class="row">${link(ref + '#_9_gameplay_effects', 'Read section 9')}${button('brief', 'Copy agent brief')}${download}</div>
    <section class="lesson"><h2>Start with the data</h2><p>Open the YAML and find <code>duration</code>. It controls the lifetime of the effect. The host reads the current speed each step and uses it for wheel motion, belt travel or ball velocity.</p>${link('libraries/', 'Try in a runtime')}</section>
    ${lessons.map(([id, name, num, description]) => `<section class="lesson" id="${id}"><h2>${name}</h2><p>${description}</p>${num === '9' ? link(playDocs + id.replace('playtests', 'playtest') + '.md', 'Open guide ↗') : link(ref + '#_' + num + '_' + specId[num], 'Read section ' + num + ' ↗')}</section>`).join('')}
    <div class="row lesson">${button('markdown', 'Copy Markdown')}${link(ref + 'genres/index.html', 'Genre packs ↗')}${link('agents/', 'Agent guide →')}</div>
    </article>`
}
function agents() {
  return `<article class="guide wrap">
    <h1 id="quickstart">Agent guide${dot}</h1>
    <p class="intro">Give your coding agent a gameplay rule and a test that tells you if it works.</p>
    <pre id="prompt">Use UGAS to double a conveyor’s speed from 5 to 10 m/s for <span data-duration>4 seconds</span>. Check its speed before, during and at expiry. Show the expected and observed speeds.</pre>
    <div class="row">${button('prompt', 'Copy prompt', 'btn')}${button('download', 'Download test case ' + icon('arrow-down'), 'plain')}</div>
    <h2>Expected result</h2>
    <p>The belt starts at 5 m/s, runs at 10 m/s for <span data-duration>4 seconds</span>, then returns to 5 m/s. The base speed stays the same.</p>
    <details class="guide-topic" id="validation"><summary>Run the test locally</summary>
      <p>Unzip the test case. With Node 24 or newer, run these commands in the extracted folder.</p>
      <pre>${installRuntime}
npx ugas-play validate .
node check.mjs</pre>
      <p id="playtesting">The effect starts at simulation time 1 s. The test checks the speed just before expiry, at expiry and immediately after it.</p>
      <p id="grading">If a check fails, compare the first mismatched value and its timestamp. Return the entity files, scenario, versions and JSON grade.</p>
      <div class="row">${link(playDocs + 'playtest.md', 'Playtesting ↗')}${link(playDocs + 'grading.md', 'Grading ↗')}${link(playDocs + 'replay.md', 'Replay ↗')}</div>
    </details>
    <details class="guide-topic" id="writing-rules"><summary>Adjust the example</summary>
      <p>Change the duration to update the prompt and the downloaded test case.</p>
      <div class="row">${adjust}${yaml}${button('brief', 'Copy brief with files')}</div>
      <p>Use ${version} for this example. Define Speed in Motion, attach Motion to Conveyor and write a timed Multiply modifier. Keep entity names stable across files.</p>
      <div class="row">${link('manuals/?object=1', 'Try the conveyor')}${link(consumerGuide, 'Consumption guide ↗')}</div>
    </details>
    <details class="guide-topic" id="agent-skills"><summary>Agent skills and references</summary>
      ${skills.map(({ label, name, url }) => `<p>${link(url, label + ' ↗')} with <code>${name}</code></p>`).join('')}
      <div class="row">${link('agents/quickstart.md', 'Quickstart.md')}${link(docs + 'llms.txt', 'llms.txt')}${link(docs + 'llms-full.txt', 'llms-full.txt')}${link(ref + 'schemas/', 'Schemas')}${link('benchmarks/', 'Benchmarks')}</div>
    </details>
  </article>`
}
function libraries() {
  const configs = [
    [
      'JS',
      'JavaScript / TypeScript',
      'Run in Node.js or the browser.',
      'Terminal',
      installRuntime,
      'Quickstart',
      'libraries/#js',
      js,
    ],
    [
      '◇',
      'Unity',
      'Import YAML packs as ScriptableObjects.',
      'Package Manager',
      unityInstall,
      'Unity manual',
      unityManual,
      unity,
    ],
  ]
  return `<section class="wrap catalog"><h1>Choose a runtime${dot}</h1><p class="intro">Run your game’s rules in the engine or test them headlessly before a build.</p>
  <div class="implementations">${configs
    .map(
      ([mark, title, desc, label, cmd, action, url, source]) => `<div>
    <div class="row"><strong class="brand-mark">${mark}</strong><div><h2>${title}</h2><p>${desc}</p></div></div>
    <div class="kicker">${label}</div><button class="command" data-action="command"><code>${cmd}</code>${icon('copy')}</button>
    <div class="row">${link(url, action, 'btn paper')}${link(source, 'GitHub ↗')}</div></div>`,
    )
    .join('')}</div>
    <div class="kicker">How it connects</div><div class="diagram">
      <button data-action="yaml">${icon('file-code')}UGAS data</button><i></i><div><a href="libraries/#js">JS runtime</a><a href="libraries/#unity">Unity runtime</a></div><i></i>
      <a href="manuals/">${icon('activity')}Gameplay state</a>
    </div>
    <div class="row">${download}${link(specPackage, '@ugas/spec ↗')}${link(docs + 'versions.json', 'Version index ↗')}</div>
    <section class="lesson" id="js"><h2>JavaScript quickstart</h2><p>With Node 24+, extract the test case, install the runtime above and run <code>node check.mjs</code>. The fixture targets ${version}. In a browser, advance your controller every simulation step and read the current speed.</p><div class="row">${link(playDocs + 'conformance.md', 'Conformance ↗')}${link(viewerGuide, 'Three.js viewer ↗')}${link('https://www.npmjs.com/package/@ugas/runtime', 'npm ↗')}${link('agents/#playtesting', 'Test guide')}</div></section>
    <section class="lesson" id="unity"><h2>Unity setup</h2><p>Use Unity 6000.3 or newer. Add the Git URL in Package Manager, then choose Assets → UGAS → Import Spec Pack. Select a genre folder. Bind the controller assets to scene objects and use Speed to drive their motion. Check the package revision against your chosen spec before importing.</p><div class="row">${link(unity + '/ci/conformance~', 'Conformance ↗')}${link(unityManual + 'llms.txt', 'Unity agent index ↗')}</div></section>
    <section class="lesson"><div class="kicker">Integration ideas</div><h2>Beyond these runtimes</h2>
    <p>These are examples for building your own integrations. The two packages above provide the working implementations.</p>
    <div class="ideas">${[
      ['Unreal Engine', 'Map a controller to a component and feed Speed into a vehicle movement component.'],
      ['Godot', 'Let a node own a controller. Read the current multiplier on each physics tick.'],
      ['Blender', 'Export custom object properties as UGAS attributes alongside the scene.'],
      [
        'AI world generators',
        'Generate rules with the world, validate entity references, then test a fixed set of inputs before rendering.',
      ],
    ]
      .map(([name, desc]) => `<div><h3>${name}</h3><p>${desc}</p></div>`)
      .join('')}</div>${link(spec, 'Implementation reference ↗')}</section>
  </section>`
}
function benchmarks() {
  return `<div class="wrap catalog">
    <section class="summary"><div><span class="sample kicker">Sample data</span><h1>Model benchmarks${dot}</h1>
    <p class="intro">How well do agents build and repair gameplay?</p>
    <div class="row">${link('./#why', 'Your playtest history')}${link('benchmarks/#method', 'Methodology')}${button('scores', icon('download') + ' Download JSON')}</div></div>
    <div id="comparison"></div></section>
    <div class="between bench-options"><div class="tabs">${['Leaderboard', 'Task matrix', 'Run history'].map((s, i) => `<button data-view="${i}">${s}</button>`).join('')}</div>
    <select id="filter" aria-label="Filter task group"><option>All tasks</option><option>Authoring</option><option>Repair</option></select></div>
    <div id="scores"></div>
    <p class="muted">Fictional models and scores for exploring the comparison. No published scores are included. ${link(benchmark + '/published', 'Published records ↗')}</p>
    <section class="lesson" id="method"><h2>Methodology</h2><p>Authoring tasks start from a brief. Repair tasks start with a broken rule. The benchmark grades the submitted data against expected gameplay. Inspect which checks passed before comparing the totals.</p>
    <p>This example uses the same 18 authoring and 12 repair tasks for every model. Pass rate divides passes by graded attempts. Token use, cost and wall time are illustrative medians per attempt. No unsupported tasks or runner errors are simulated.</p><div class="row">${link(benchmarkGuide + '#grading', 'Grading protocol ↗')}${link(benchmark + '/tasks', 'Task catalog ↗')}${link(benchmarkGuide + '#protocol', 'Run protocol ↗')}</div></section>
  </div>`
}
const playground = () => `<section class="play-index wrap"><h1>Pick an experiment${dot}</h1>
  <div class="choices"><a href="playground/heist/"><div class="kicker">Strategy / 100 trials</div><h2>The Impossible Heist</h2><p>Drive a stolen vault through a 3D harbor. Branch the route and compare futures.</p><span class="btn">Steal the vault →</span></a>
  <a href="manuals/?object=2"><div class="kicker">Arcade / Effect timing</div><h2>Double or nothing</h2><p>Test whether a speed boost wears off exactly on time.</p><span class="btn">Play with speed →</span></a></div><p class="pulse-link">${link('./#pulse', 'Benchmark a targeting change on 49 shots →')}</p></section>`
const heist = () => `<div class="local">
  <a href="playground/" class="kicker">${icon('arrow-left')} The Impossible Heist</a>
  <nav class="tabs" aria-label="Heist views">${['Getaway', 'Futures', 'Trials', 'Casebook'].map((label, i) => `<a href="playground/heist/#${i ? label.toLowerCase() : 'board'}">${label}</a>`).join('')}</nav>
  <div class="heist-tools">
    <button class="plain" aria-label="How to play" data-game="help">${icon('circle-help')}<span>How to play</span></button>
    <button class="plain" data-game="fullscreen" aria-label="Toggle fullscreen" title="Toggle fullscreen">${icon('maximize')}</button>
  </div></div>
  <template id="heist-icons">${['arrow-right', 'chevron-right', 'play', 'pause', 'skip-forward', 'radio-tower', 'shuffle', 'truck', 'file-code', 'git-fork', 'pin', 'download', 'camera', 'trophy', 'volume-2', 'volume-x', 'map', 'timer', 'zap', 'rewind', 'chart-no-axes-column', 'book-open'].map(icon).join('')}</template>
  <div id="game">
    <div id="harbor"><canvas aria-hidden="true"></canvas><div class="map-fallback" hidden></div></div>
    <div id="console"><noscript>Enable JavaScript to play the heist.</noscript></div>
  </div>`
export const pages = {
  '': {
    key: 'home',
    html: home,
    title: 'Gameplay as data',
    desc: 'Explore UGAS, the Universal Gameplay Ability System. Define game rules in data, replay deterministic playtests and track balance changes over time with AI agents.',
  },
  manuals: {
    key: 'manuals',
    html: manuals,
    title: 'Manuals',
    desc: 'Try a temporary speed boost and explore UGAS effects, attributes, tags, abilities and controllers.',
  },
  agents: {
    key: 'agents',
    html: agents,
    title: 'For agents',
    desc: 'Build a repeatable UGAS assignment with example data, expected values and a headless test.',
  },
  libraries: {
    key: 'libraries',
    html: libraries,
    title: 'Libraries',
    desc: 'Install UGAS for JavaScript, TypeScript and Unity.',
  },
  benchmarks: {
    key: 'benchmarks',
    html: benchmarks,
    title: 'Model benchmarks',
    desc: 'Explore how to compare coding agents on gameplay authoring and repair with sample scores.',
  },
  playground: {
    key: 'playground',
    html: playground,
    title: 'Playground',
    desc: 'Pick a UGAS experiment. Compare escape strategies, test effect timing or replay a targeting change.',
  },
  'playground/heist': {
    key: 'heist',
    html: heist,
    title: 'The Impossible Heist',
    desc: 'Drive a vault across three districts in a Three.js harbor. Rewind decisions, compare futures and test your route with 100 drivers.',
  },
}
