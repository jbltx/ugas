import { games } from './pulse.js'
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
const spec = docs + '%%LATEST_VERSION%%/'
const ref = docs + version + '/'
const navigation = {
  playground: 'Playground',
  manuals: 'Manuals',
  agents: 'For agents',
  benchmarks: 'Benchmarks',
  libraries: 'Libraries',
}
export const icon = (name) =>
  readFileSync(new URL(`../node_modules/lucide-static/icons/${name}.svg`, import.meta.url), 'utf8').replace(
    '<svg',
    '<svg aria-hidden="true"',
  )
const link = (href, text, style = 'link') => `<a class="${style}" href="${href}">${text}</a>`
const dot = '<span class="red">.</span>'
const button = (action, label, style = 'link') =>
  `<button class="${style}" data-action="${action}">${label}</button>`
const logo = '<a href="./" class="logo" aria-label="UGAS home">UGAS</a>'
const versionLink = link(spec, 'Full spec ' + icon('arrow-up-right'), 'btn paper')
const yaml = button('yaml', '{ } &nbsp; View YAML')
const download = button('download', icon('download') + ' Download test case')
const brief = button('brief', icon('copy') + ' Copy brief', 'btn')
const adjust = `<div class="stepper"><button data-step="-1" aria-label="Shorter duration">−</button><output data-seconds>4 s</output><button data-step="1" aria-label="Longer duration">+</button></div>`
const artwork = `<div class="worlds">
  <img src="assets/worlds.webp" alt="A racing car, an industrial conveyor and a pinball table" width="1254" height="1254" fetchpriority="high">
  <canvas width="1254" height="1254" aria-hidden="true"></canvas>
</div>`

export function masthead(active) {
  const nav = Object.entries(navigation)
    .map(
      ([key, title]) =>
        `<a href="${key}/" ${active === key || (key === 'playground' && active === 'heist') ? 'aria-current="page"' : ''}>${title}</a>`,
    )
    .join('')
  return `<header id="top"><a href="${active === 'home' ? './' : active === 'heist' ? 'playground/heist/' : active + '/'}#main" class="skip">Skip to content</a>
    ${logo}<nav id="nav" aria-label="Main">${nav}<a href="${github}" class="mobile">GitHub ↗</a></nav>
    <div class="actions">
      <button class="icon" data-action="search" aria-label="Search" title="Search (/)">${icon('search')}</button>
      <button class="icon" popovertarget="themes" aria-label="Appearance" title="Appearance">${icon('sun')}${icon('moon')}</button>
      <div popover id="themes">${['dark', 'light', 'system'].map((t, i) => `<button data-theme-choice="${t}">${icon(['moon', 'sun', 'monitor'][i])}${t}</button>`).join('')}</div>
      <a aria-label="GitHub" class="icon gh" href="${github}"><svg width="22" height="22" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.54 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02-.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48l-.01 2.2c0 .21.15.46.55.38A8.01 8.01 0 0 0 8 0Z"/></svg></a>
      ${versionLink}<button class="icon mobile" id="menu" aria-controls="nav" aria-expanded="false" aria-label="Menu">${icon('menu')}</button>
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
      <p>One YAML rule powers these three games. Change it once, run it across engines, or let an AI agent test it.</p>
      <div class="row">${link('manuals/', 'Get started ' + icon('arrow-right'), 'btn')}${link('agents/', 'Agent guide')}</div>
    </div>
    <section id="pulse" aria-label="One targeting rule in three games">
      <div class="arena-header">
        <div class="tabs" role="group" aria-label="Switch games">
          ${games.map((g, i) => `<button data-world="${i}" aria-pressed="${i === 0}">${icon(['chess-knight', 'package', 'rocket'][i])}${g.name}<span aria-hidden="true"></span></button>`).join('')}
        </div>
        <button class="icon" data-pulse="reset" aria-label="Reset experiment" title="Reset experiment">${icon('rotate-ccw')}</button>
      </div>
      <div class="aim-zone">
        <div id="arena" tabindex="0" role="button" aria-label="Aim the pulse with arrow keys and press Enter to fire">
          <canvas aria-hidden="true"></canvas>
          <noscript>Enable JavaScript to play. The same rule selects red pieces, cargo and ships by tag and distance.</noscript>
        </div>
        <div class="aim-hint">${icon('crosshair')} Tap to aim &amp; fire</div>
        <button class="icon pulse-motion" data-pulse="motion" aria-label="Pause ambient motion">${icon('pause')}${icon('play')}</button>
      </div>
      <div class="arena-status" role="status"><strong id="objective">Knock out every red piece. Spare white.</strong><button id="advice" class="link" hidden></button></div>
      <div class="rule-controls">
        <div class="target-filter" role="group" aria-labelledby="filter-name">
          <span id="filter-name" class="kicker">Targets</span>
          <div><button data-filter-red="no" aria-pressed="true">All</button><button data-filter-red="yes" aria-pressed="false">Red only</button></div>
        </div>
        <label class="radius"><span class="kicker">Radius <output id="reach" for="range">2.5</output></span>
          <input type="range" aria-label="Pulse radius" id="range" min="1" max="4" step=".5" value="2.5"></label>
        <button id="cast" class="btn" data-pulse="fire">${icon('crosshair')} <span>Fire pulse</span></button>
      </div>
      <div class="under-controls">
        <button data-pulse="inspect" class="plain">${icon('braces')} View rule</button>
        <span id="progress" aria-live="polite">1 rule · 3 games</span>
        <button data-pulse="sweep" class="plain">${icon('grid-3x3')} Test 147 shots</button>
      </div>
    </section>
  </section>
  <section class="wrap story transfer" id="why">
    <div class="kicker">Inside the experiment</div>
    <h2 class="display">One rule, three games${dot}</h2>
    <p class="lead">UGAS is an open standard for describing gameplay in data. Here it decides which objects the pulse marks. Each game decides what a mark does.</p>
    <div class="transfer-body">
      <div class="file-panel">
        <div class="between"><span class="kicker">Pulse.yaml</span><button class="plain" data-pulse="copy">${icon('copy')} Copy YAML</button></div>
        <pre id="live-rule">name: Pulse
durationPolicy: Infinite
grantedTags: [State.Marked]
area:
  shape: Sphere
  radius: 2.5
  requireTags: []</pre>
        <div class="row"><button class="link" data-pulse="toggle">Require Color.Red</button>${link(ref + '#_17_3_range_and_area_application', 'Read the spec ↗')}</div>
      </div>
      <div>
        <div class="kicker" id="report-title">Predicted at D4</div>
        <div id="game-summary"></div>
        <p id="explain">Switch to Red only. The same field protects white objects in all three games.</p>
      </div>
    </div>
    <div class="row">${link('libraries/', 'Choose a runtime', 'btn paper')}${link('manuals/', 'Learn about effects')}</div>
  </section>
  <section class="heist-tease"><div class="wrap"><div class="kicker">Playground / The Impossible Heist</div><h2 class="display">Steal the vault${dot}</h2>
    <p>Jam a camera. Split the future. Test your escape plan against a hundred drivers.</p>
    ${link('playground/heist/', 'Enter the heist ' + icon('arrow-right'), 'btn')}</div></section>
  <section class="wrap story" id="agents"><div class="kicker">Deterministic playtesting</div><h2 class="display">Can an agent solve it<span class="red">?</span></h2>
    <p class="lead">Ask an agent to find the smallest pulse that clears all three games from the center. The test pack includes your rule, every layout and 147 expected outcomes. Run it without a graphics engine to catch the first target that changes.</p>
    <div class="row"><button class="btn" data-pulse="pack">${icon('download')} Download playtest</button><button class="link" data-pulse="brief">Copy agent brief</button>${link('benchmarks/', 'Model benchmarks')}</div></section>`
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
const pane = (title, sidebar, main) =>
  `<div class="docs wrap"><aside><div class="kicker">${title}</div>${sidebar}</aside><article>${main}</article></div>`
const chapter = (text) =>
  `<div class="between"><div class="kicker">${text}</div>${button('markdown', icon('copy') + ' Copy Markdown', 'plain')}</div>`
const specId = {
  4: 'gameplay_controller_gc',
  5: 'attributes',
  7: 'gameplay_tags',
  8: 'gameplay_abilities',
  9: 'gameplay_effects',
}
function manuals() {
  const sections = lessons
    .map(([id, name]) => link('manuals/#' + id, name, ''))
    .toSpliced(3, 0, link('manuals/#effects', 'Effects', ''))
    .toSpliced(
      5,
      0,
      '<hr><div class="kicker">Practice</div>' + link(ref + 'genres/index.html', 'Genre packs ↗', ''),
    )
  return pane(
    'Manuals',
    link('manuals/#main', 'Start here', '') + sections.join(''),
    `${chapter('Manuals &nbsp; / &nbsp; Effects')}
    <h1 id="effects">Make a rule expire${dot}</h1><p class="intro">Double the speed for <span data-seconds>4 s</span>. What happens when the effect ends?</p>
    <div class="tabs">${objects.map((o, i) => link('manuals/?object=' + i, o.label, 'object-tab')).join('')}</div>
    <div class="lab">
      <div class="lab-tools"><div class="kicker">Duration</div>${adjust}${button('boost', 'Boost belt', 'btn boost')}${yaml}</div>
      <div class="closeup">${artwork}<b class="meter">5 m/s</b><button class="icon pause" data-action="motion" aria-label="Pause motion">${icon('pause')}${icon('play')}</button></div>
    </div>
    <h2>What changed?</h2><p id="observed">The multiplier expires after 4 seconds. The belt returns to 5 m/s.</p>
    <div class="row">${link(ref + '#_9_gameplay_effects', 'Read section 9')}${button('brief', 'Copy agent brief')}${download}</div>
    <section class="lesson"><h2>Start with the data</h2><p>Open the YAML and find <code>duration</code>. It controls the lifetime of the effect. The host reads the current speed each step and uses it for wheel motion, belt travel or ball velocity.</p>${link('libraries/', 'Try in a runtime')}</section>
    ${lessons.map(([id, name, num, description]) => `<section class="lesson" id="${id}"><h2>${name}</h2><p>${description}</p>${num === '9' ? link(playDocs + id.replace('playtests', 'playtest') + '.md', 'Open guide ↗') : link(ref + '#_' + num + '_' + specId[num], 'Read section ' + num + ' ↗')}</section>`).join('')}`,
  )
}
function agents() {
  return pane(
    'Agent manual',
    ['Quickstart', 'Writing rules', 'Validation', 'Playtesting', 'Grading', 'Agent skills']
      .map((s) => link('agents/#' + s.toLowerCase().replace(' ', '-'), s, ''))
      .join('') +
      `<hr><div class="kicker">Resources</div>${[
        [docs + 'llms.txt', 'llms.txt'],
        [docs + 'llms-full.txt', 'llms-full.txt'],
        [ref + 'schemas/', 'Schemas'],
        ['agents/quickstart.md', 'Markdown'],
      ]
        .map(([url, s]) => link(url, icon('file-text') + s, ''))
        .join('')}`,
    `${chapter('For agents &nbsp; / &nbsp; Quickstart')}<h1 id="quickstart">Give your agent a rule${dot}</h1>
    <p class="intro">Describe the change and define a test.</p>
    <div class="agent-lab"><div><div class="kicker">Brief</div><p>Double belt speed from 5 to 10 m/s. Restore the original speed on expiry.</p>${adjust}${brief}</div>
    <div><div class="between kicker">Expected speed <span>m/s</span></div>
    <svg viewBox="0 0 360 160" class="chart" role="img" aria-label="Speed rises from five to ten, then returns to five at expiry">
      <defs><pattern id="dots" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".6" fill="currentColor"/></pattern><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#f21" stop-opacity=".4"/><stop offset="1" stop-color="#f21" stop-opacity="0"/></linearGradient></defs>
      <path fill="url(#dots)" d="M25 4H360V130H25Z"/><g fill="currentColor"><text x="0" y="36">10</text><text x="6" y="108">5</text><text x="84" y="151">0 s</text><text data-seconds x="245" y="151">4 s</text></g>
      <path d="M25 103H95V31H255V103H356" stroke="#f21" stroke-width="2.5" fill="url(#fill)"/><path d="M95 31V130M255 31V130" stroke="currentColor" stroke-dasharray="3 3"/><circle cx="95" cy="31" r="4" fill="currentColor"/><circle cx="255" cy="31" r="4" fill="currentColor"/>
    </svg></div></div>
    <h2>What to verify</h2><div class="readings"><div>Before activation<b>5 m/s</b></div><div>After <span data-before>3.9</span> s<b>10 m/s</b></div><div>After <span data-after>4.1</span> s<b>5 m/s</b></div></div>
    <div class="row">${download}${yaml}${link('manuals/?object=1', 'Back to example')}</div>
    <section class="lesson" id="writing-rules"><h2>Writing rules</h2><p>Pin the spec to ${version} for this task. Define Speed in Motion, attach Motion to Conveyor and write a timed Multiply modifier. Keep all entity names stable across files.</p>${link(consumerGuide, 'Consumption guide')}</section>
    <section class="lesson" id="validation"><h2>Validation</h2><p>Unzip the test case. In that directory, install Node 24 or newer and run the commands below to check schemas and references.</p><pre>${installRuntime}
npx ugas-play validate .</pre></section>
    <section class="lesson" id="playtesting"><h2>Playtesting</h2><p>Run <code>node check.mjs</code>. The scenario activates the effect at simulation time 1 s. Check just before expiry, exactly at expiry and immediately after it. Speed should already be 5 m/s at expiry.</p>${link(playDocs + 'playtest.md', 'Playtest manual ↗')}</section>
    <section class="lesson" id="grading"><h2>Grading</h2><p>Return the entity files, scenario, versions and JSON grade. Report the first mismatched value with its timestamp. Keep invalid input separate from a failed gameplay expectation.</p><div class="row">${link(playDocs + 'grading.md', 'Grading ↗')}${link(playDocs + 'replay.md', 'Replay ↗')}${link('benchmarks/', 'Model benchmarks')}</div></section>
    <section class="lesson" id="agent-skills"><h2>Agent skills</h2>
    <p>Choose a skill for the job and give your agent its instructions. For the conveyor example, start with <code>ugas-schema-author</code>.</p>
    ${skills.map(({ label, name, url }) => `<p>${link(url, label + ' ↗')} &nbsp; <code>${name}</code></p>`).join('')}</section>`,
  )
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
  return `<section class="wrap catalog"><h1>Choose a runtime${dot}</h1><p class="intro">Use the same gameplay data in your engine or headless tests.</p>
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
    <div class="row">${link('benchmarks/#method', 'Methodology')}${button('scores', icon('download') + ' Download JSON')}</div></div>
    <div id="comparison"></div></section>
    <div class="between bench-options"><div class="tabs">${['Leaderboard', 'Task matrix', 'Run history'].map((s, i) => `<button data-view="${i}">${s}</button>`).join('')}</div>
    <select id="filter" aria-label="Filter task group"><option>All tasks</option><option>Authoring</option><option>Repair</option></select></div>
    <div id="scores"></div>
    <p class="muted">Fictional models and scores for exploring the comparison. No published scores are included. ${link(benchmark + '/published', 'Published records ↗')}</p>
    <section class="lesson" id="method"><h2>Methodology</h2><p>Authoring tasks start from a brief. Repair tasks start with a broken rule. The benchmark grades the submitted data against expected gameplay. Inspect which checks passed before comparing the totals.</p>
    <p>This example uses the same 18 authoring and 12 repair tasks for every model. Pass rate divides passes by graded attempts. Token use, cost and wall time are illustrative medians per attempt. No unsupported tasks or runner errors are simulated.</p><div class="row">${link(benchmarkGuide + '#grading', 'Grading protocol ↗')}${link(benchmark + '/tasks', 'Task catalog ↗')}${link(benchmarkGuide + '#protocol', 'Run protocol ↗')}</div></section>
  </div>`
}
const playground =
  () => `<section class="play-index wrap"><div class="kicker">Playground</div><h1>Pick an experiment${dot}</h1>
  <div class="choices"><a href="playground/heist/"><div class="kicker">Strategy / 100 trials</div><h2>The Impossible Heist</h2><p>Change the rules of a getaway and compare futures.</p><span class="btn">Steal the vault →</span></a>
  <a href="manuals/?object=2"><div class="kicker">Arcade / Shared effects</div><h2>Double or nothing</h2><p>Apply one boost to three very different machines.</p><span class="btn">Play with speed →</span></a></div></section>`
const heist = () => `<div class="local"><a href="playground/" class="kicker">← &nbsp; The Impossible Heist</a>
  <nav class="tabs" aria-label="Heist views">${['board', 'futures', 'trials'].map((s) => `<a href="playground/heist/#${s}">${s}</a>`).join('')}</nav>
  <button class="plain" data-game="help">How to play ${icon('circle-help')}</button></div>
  <div id="game"><noscript>Enable JavaScript to simulate the heist.</noscript></div>`
export const pages = {
  '': {
    key: 'home',
    html: home,
    title: 'Gameplay as data',
    desc: 'Explore UGAS, the Universal Gameplay Ability System. Write one gameplay rule, try three worlds and give an AI agent a repeatable test.',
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
    desc: 'Pick a UGAS experiment. Compare escape strategies or share a speed boost across genres.',
  },
  'playground/heist': {
    key: 'heist',
    html: heist,
    title: 'The Impossible Heist',
    desc: 'Play a heist, change the rules and test your plan in a hundred deterministic trials.',
  },
}
