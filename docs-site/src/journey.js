import { modelSection } from './benchmarks.js'

const chapters = [
  ['Action', 'One effect'],
  ['Racing', 'Stacking modifiers'],
  ['Puzzle', 'Chain reactions'],
  ['Strategy', 'Deterministic replay'],
]
const packs = [
  ['RPG', 'rpg'],
  ['Shooter', 'shooter'],
  ['Combat', 'combat'],
  ['Sports', 'sports'],
  ['Casual', 'casual'],
  ['Survival crafting', 'survival-crafting'],
]
export function journey(icon, report) {
  const heading = (i, title) =>
    `<div><div class="eyeline">0${i + 1} &nbsp;/&nbsp; ${chapters[i].join(' &nbsp; + &nbsp; ')}</div><h2>${title}.</h2></div>`
  const play = (id, label, keys = '') =>
    `<button class="cta" id="${id}">${icon('play')}${id === 'drive' ? icon('pause') : ''}<span>${label}</span>${keys}</button>`
  const reset = (name) => `<button class="rewind" aria-label="Reset ${name}">${icon('rotate-ccw')}</button>`
  const preview = (file, alt, attributes) => `<picture>
 <source data-noire media="not all" srcset="assets/${file}-noire.webp">
 <img ${attributes} src="assets/${file}.webp" alt="${alt}">
 </picture>`
  const stage = (
    file,
    scene,
    description,
    extra = '',
  ) => `<div class="demo-stage" tabindex="0" aria-label="${description}">
 ${preview(file, description, 'loading="lazy"')}
 <canvas aria-hidden="true" hidden></canvas>
 <div class="scene-label">${scene}</div><button class="enlarge" aria-label="Expand or restore demo">${icon('maximize')}</button>
 ${extra}<div class="stage-status" role="status"></div></div>`
  const switches = (id, names) =>
    `<div class="switches" id="${id}">${names.map((n, i) => `<button aria-pressed="${!i}">${n}</button>`).join('')}</div>`
  const stat = (value, label) => `<div class="stat"><b>${value}</b><small>${label}</small></div>`
  const glyph = `<span class="dashmark">${icon('chevrons-right')}</span>`
  return `<div class="journey">
 <section class="cover band">
 ${preview('main', 'An armored runner in a red scarf dashes forward', 'class="runner" width="1550" height="969" fetchpriority="high"')}
 <div class="pitch"><h1>Universal<br>Gameplay<br>Ability System<span>.</span></h1>
 <p>An open gameplay spec and runtime library for any genre. Define rules in YAML or JSON, playtest them in 3D and replay every decision.</p>
 <div class="row"><a class="cta" href="./#action">Play the demos ${icon('arrow-down')}</a><a class="cta outline" href="%%SPEC_BASE%%">${icon('book-open')} Read the spec</a></div>
 <a class="engine" href="libraries/">${icon('box')} Three.js &nbsp; + &nbsp; @ugas/runtime</a></div>
 <div class="picker">${glyph}<a id="feature" href="./#action"><small>Action &nbsp;01 / 04</small><strong>Phase Dash</strong></a>
 <button aria-label="Previous demo">${icon('arrow-left')}</button><button aria-label="Next demo">${icon('arrow-right')}</button></div>
 </section>
 <nav class="band chapters" id="journey" aria-label="Demo progression">${chapters.map(([genre, concept], i) => `<a href="./#${genre.toLowerCase()}"><em>0${i + 1}</em><strong>${genre} <i style="--level:${(i + 1) * 25}%"></i></strong><span>${concept}</span></a>`).join(icon('arrow-right'))}</nav>
 <noscript><p class="band">Enable JavaScript for the interactive demos.</p></noscript>
 <section class="band chapter" id="action">
 <div class="chapterhead">${heading(0, 'Land one hit')}<p>Press Space to dash through the drone. Three.js draws the scene. The UGAS runtime applies the damage.</p></div>
 <div class="player">
 ${stage('arena', '3D demo / Phase Dash', 'Runner facing a training drone. Press Space to dash.', '<span class="marker you">You</span><span class="marker hp">40 HP</span>')}
 <div class="console">${glyph}${stat('Phase Dash', 'Movement')}${stat('<span id="hit">−40</span>', 'Health')}${stat('<span id="health">0 / 40</span>', 'After hit')}
 <button id="view-rule" aria-label="Damage effect YAML" aria-controls="tuning" aria-expanded="true">${icon('book-open')} <span>Hide YAML</span></button>
 ${play('attack', 'Dash', '<kbd>Space</kbd>')}${reset('dash')}</div>
 <div id="tuning"><div><label for="damage">Damage per hit</label><p>Lower it to 20 and dash again. Does the drone survive?</p>
 <div class="row"><input id="damage" type="range" min="0" max="60" step="5" value="40"><output for="damage" id="amount">40</output></div></div>
 <div><button id="copy-hit" aria-label="Copy damage effect">GE_DashHit.yaml ${icon('copy')}</button>
 <pre>modifiers:
  - attribute: <span>Health</span>
    operation: <span>Add</span>
    magnitude: <mark id="magnitude">-40</mark></pre></div></div>
 </div></section>
 <section class="band chapter split" id="racing">
 <div>${heading(1, 'Feel the grip')}<p>Now two effects act on the same attribute. Drive onto mud and watch the surface cut tire grip by 60% while the upgrade stays active.</p>
 ${switches('terrain', ['Mud', 'Asphalt'])}
 <dl><dt>Sport tires</dt><dd>× 1.10</dd><dt>Surface</dt><dd id="factor">× 0.40</dd></dl>
 <div class="result">Tire grip <output>1.10 ${icon('arrow-right')} <b id="grip">0.44</b></output></div>
 <button class="inline" id="inspect">Inspect modifiers ${icon('arrow-right')}</button></div>
 <div class="player">${stage('rally', '3D demo / Red Mesa', 'Rally car on a canyon road. Use WASD or arrows to steer and brake.', '<div class="speed"><b>86</b> km/h</div>')}
 <div class="console"><div class="keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Drive &nbsp; <kbd>Shift</kbd> Drift</div>
 <div class="steer" role="group" aria-label="Hold to drive"><button data-key="a" aria-label="Left">◀</button><button data-key="d" aria-label="Right">▶</button><button data-key="shift">Drift</button><button data-key="s">Brake</button><button data-key="w" aria-label="Accelerate">Gas</button></div>
 ${reset('race')}${play('drive', 'Drive car')}</div></div>
 </section>
 <section class="band chapter split" id="puzzle">
 <div>${heading(2, 'Chain a combo')}<p>Now the order matters. Make two swaps within 2.5 seconds. When the falling gems match again, the combo and cascade multiply each other.</p>
 <ol class="combo"></ol><div id="formula"></div><div class="result">Total score <output id="total">900</output></div>
 <button id="step-combo" class="inline"><span>Step through the cascade</span> ${icon('arrow-right')}</button></div>
 <div class="player">${stage('board', '3D demo / Gem Grove', 'Match three gems. Select adjacent gems to swap.')}
 <div class="console">${stat('<span id="score">900</span> / 1,000', 'Score')}${stat('<span id="left">23</span>', 'Moves left')}${stat('<span id="swaps">2</span>', 'Swaps')}${reset('puzzle')}${play('board', 'Play board')}</div></div>
 </section>
 <section id="strategy"><div class="band chapter">
 <div class="chapterhead">${heading(3, 'Hold the pass')}<p>Start with 50 minerals and earn 10 per second. A turret costs 150 and a unit costs 50. Replay both build orders before enemies reach the base at 32 seconds.</p></div>
 <div class="between">${switches('order', ['A · Build first', 'B · Train first'])}<button class="inline" id="compare">Compare openings ${icon('arrow-right')}</button></div>
 <div class="player">${stage(
   'fort',
   '3D replay / Iron Pass',
   'A turret under construction at a mining outpost.',
   `<div class="telemetry">${stat('<span id="minerals">100</span>', 'Minerals')}${stat('<span id="supply">3</span> / 10', 'Supply')}${stat('<span id="eta">5 s</span>', 'Until ready')}<span id="verified"></span></div>`,
 )}
 <div class="console">${reset('simulation')}<button id="play-time" aria-label="Play or pause replay">${icon('play')}${icon('pause')}</button><button id="next-time" aria-label="Next second">${icon('step-forward')}</button><output id="clock">00:25 / 00:40</output><button id="rate">1×</button></div>
 <div class="timeline"><div class="ruler">${Array.from({ length: 9 }, (_, i) => `<span>${i * 5}s</span>`).join('')}</div>
 ${['Turret', 'Unit', 'Enemy wave'].map((a, i) => `<div class="track"><span>${a}</span><div><b>${['Build · 20 s', 'Train · 15 s', 'At base'][i]}</b></div></div>`).join('')}
 <input aria-label="Replay time in seconds" type="range" min="0" max="40" step="1" value="25"></div>
 </div>
 <div class="between verdict"><p id="verdict" role="status"></p><button id="script" class="inline">View replay inputs ${icon('arrow-right')}</button></div>
 </div></section>
 <section id="packs" class="band chapter"><div class="chapterhead"><div><div class="eyeline">Genre packs</div><h2>Try another genre.</h2></div><p>Each pack adds its own rules to the same core spec. Start with a template, then change the data.</p></div>
 <div class="gallery">${packs.map(([title, slug], i) => `<a href="%%SPEC_BASE%%genres/${slug}/index.html"><div style="background-position:${(i % 3) * 50}% ${i < 3 ? 0 : 100}%"></div>${title} ${icon('arrow-up-right')}</a>`).join('')}</div>
 </section>
 ${modelSection(report, true)}
 <section class="finish"><div class="band chapter"><div class="eyeline">Integration</div><h2>From demo<br>to your game.</h2>
 ${[
   [
     'box',
     'TypeScript and Unity',
     'Run @ugas/runtime in Node or a browser. In Unity, author abilities as ScriptableObjects.',
     'libraries/',
   ],
   [
     'globe',
     'AI world generators',
     'Build characters from genre packs. Validate their abilities against the schemas in @ugas/spec.',
     'agents/#writing-rules',
   ],
   [
     'bot',
     'AI playtest agents',
     'Let an agent play the encounter, check how much Health remains and replay any failed test.',
     'agents/#playtesting',
   ],
 ]
   .map(
     ([symbol, title, desc, url]) =>
       `<a class="integration" href="${url}">${icon(symbol)}<div><h3>${title}</h3><p>${desc}</p></div></a>`,
   )
   .join('')}
 <div class="row"><a href="libraries/" class="cta">Get started ${icon('arrow-right')}</a><a class="cta outline" href="%%SPEC_BASE%%">${icon('book-open')} Read the spec</a></div>
 </div></section></div>`
}
