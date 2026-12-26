import { stringify } from 'yaml'
import { definitions } from './quest/definitions.js'
import { chapters, defaults } from './quest/chapters.js'
import { concepts, experiments, paths, number, conceptId } from './handbook.js'
import { journey } from './journey.js'
import { modelSection } from './benchmarks.js'
import { readFileSync } from 'node:fs'
import { version, installRuntime, brief } from './rules.js'
import {
  github,
  js,
  viewerGuide,
  playDocs,
  unity,
  unityInstall,
  unityManual,
  skills,
  consumerGuide,
  specPackage,
} from './project.js'

const docs = 'https://ugas.jbltx.com/'
const spec = '%%SPEC_BASE%%'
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
const wordmark = readFileSync(new URL('./wordmark.svg', import.meta.url), 'utf8')
const logo = `<a href="./" class="logo" aria-label="UGAS home">
  <img src="assets/mark.svg" alt="" width="40" height="40">${wordmark}
</a>`
/** `skip` is where the skip link leads: the page's own #main by default, written for a page with a <base>. */
export function masthead(active, skip) {
  const item = (key, title) =>
    `<a href="${key}/" ${active === key || (key === 'docs' && active === 'reference') ? 'aria-current="page"' : ''}>${title}</a>`
  const nav = `${item('journey', 'Journey')}${item('docs', 'Docs')}${item('agents', 'Agent guide')}${item('libraries', 'Libraries')}${item('benchmarks', 'Benchmarks')}`
  const route = active === 'home' ? './' : active === 'reference' ? 'docs/reference/' : active + '/'
  return `<header id="top"><a href="${skip ?? route + '#main'}" class="skip">Skip to content</a>
    ${logo}<nav id="nav" aria-label="Main">${nav}<a href="${github}" class="mobile">GitHub ${icon('arrow-up-right')}</a></nav>
    <div class="actions">
      <button class="icon" data-action="search" aria-label="Search" title="Search (/)">${icon('search')}</button>
      <button class="icon" popovertarget="themes" aria-label="Appearance" title="Appearance">${icon('sun')}${icon('moon')}</button>
      <div popover id="themes">${[
        ['light', 'sun', 'Winter Frost'],
        ['dark', 'moon', 'Noire'],
        ['system', 'monitor', 'System'],
      ]
        .map(
          ([theme, symbol, label]) => `<button data-theme-choice="${theme}">${icon(symbol)}${label}</button>`,
        )
        .join('')}</div>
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
   <div class="between">${logo}<div class="row">${link(docs + 'llms.txt', 'llms.txt')}${link(spec + 'SPEC.md', 'Markdown')}${link(spec, 'Full spec ↗')}${link('./#versions', 'Versions')}${link(github, 'GitHub ↗')}</div></div></footer>`
}
const zip = link('agents/haste.zip', icon('download') + ' Download test case', 'btn')
function codeSample(doc) {
  const text = stringify(doc).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  return `<div class="sample"><div class="between"><strong>${doc.name}.yaml</strong>${button('copy-yaml', icon('copy') + ' Copy', 'plain')}</div><pre><code>${text}</code></pre></div>`
}
function example(n, file) {
  const doc = definitions(n, defaults)[file]
  return `<details class="source"><summary>${icon('code-xml')} View ${file}.yaml</summary>${codeSample(doc)}${link(doc.$schema, 'Open schema ↗')}</details>`
}
const launch = (n) =>
  link('journey/?chapter=' + n, icon('play') + ' Play chapter ' + number(n), 'plain launch')
function handbook(active, eyebrow, title, lead, body) {
  const nav = [
    ['docs', 'route', 'RPG learning path'],
    ['docs/reference', 'book-open', 'Concept reference'],
    ['agents', 'bot', 'Agent guide'],
    ['libraries', 'boxes', 'Libraries'],
  ]
  return `<div class="band handbook"><aside class="doc-nav">
  <div class="kicker">Documentation</div>
  <label class="doc-search">${icon('search')}<input id="learn-search" type="search" aria-label="Search docs" placeholder="Search docs"><kbd>/</kbd></label>
  <nav aria-label="Documentation">${nav.map(([route, id, title]) => `<a href="${route}/" ${route === active ? 'aria-current="page"' : ''}>${icon(id)}${title}</a>`).join('')}
  ${link(spec, icon('scroll-text') + ' Full spec ↗', 'plain')}</nav>
  <div class="version">Examples · ${version}</div>
  </aside><article class="guide">
  <section id="doc-results" hidden><h1>Search results</h1><p role="status"></p><div></div></section>
  <div id="doc-page"><div class="eyeline">${eyebrow}</div><h1>${title}${dot}</h1><p class="intro">${lead}</p>${body}</div></article></div>`
}
function learning() {
  const lessons = chapters.map((chapter, i) => {
    const [file, tip] = experiments[i]
    return `<section class="lesson" id="chapter-${i + 1}">
   <div class="lesson-head"><span class="num" data-completed="${i + 1}">${number(i + 1)}</span>
   <div><h3>${chapter.title}</h3><small>${chapter.topic}</small></div>${launch(i + 1)}</div>
   <p>${tip}</p>${example(i + 1, file)}
  </section>`
  })
  return handbook(
    'docs',
    'Journey · 16 chapters',
    'RPG learning path',
    'Follow the Wanderer from an empty mountain sanctuary to the Sentinel fight. Each chapter adds a rule you can edit and play.',
    `<div class="doc-banner"><span>The Ember Sanctum</span><a class="btn" href="journey/" data-journey>${icon('play')} <span>Start Journey</span></a></div>
 <p class="hint">Play in order to carry your choices forward. Opening a different chapter starts it at its checkpoint with your chosen rules. Examples below use the defaults.</p>
 <nav class="jump" aria-label="Learning path sections">${paths.map((label, i) => link('docs/#part-' + (i + 1), label, 'plain')).join('')}</nav>
 ${paths.map((label, i) => `<h2 id="part-${i + 1}">${label}</h2>${lessons.slice(i * 4, i * 4 + 4).join('')}`).join('')}
 <div class="row">${link('docs/reference/', 'Concept reference →')}${link('agents/', 'Write a test with an agent →')}</div>`,
  )
}
function reference() {
  return handbook(
    'docs/reference',
    'UGAS concepts',
    'Concept reference',
    'See how each rule works in the RPG. Inspect the exact default YAML, follow its schema or open the corresponding chapter.',
    `<nav class="jump" aria-label="Concepts">${concepts.map(([title]) => link('docs/reference/#' + conceptId(title), title, 'plain')).join('')}</nav>
 ${concepts.map(([title, n, file, text]) => `<section class="term" id="${conceptId(title)}"><h2>${title}</h2><p>${text}</p><div class="row">${launch(n)}${link('docs/#chapter-' + n, chapters[n - 1].title + ' lesson')}</div>${example(n, file)}</section>`).join('')}
 <div class="row">${link(spec, 'Full specification ↗')}${link(spec + 'SPEC.md', 'Markdown ↗')}${link(spec + 'schemas/bundle.json', 'Schemas ↗')}</div>`,
  )
}
function agents() {
  return handbook(
    'agents',
    'Authoring and testing',
    'Agent guide',
    'Give your coding agent a single gameplay change and a way to prove it works. This exercise uses the default Wanderer from chapter four.',
    `<h2 id="quickstart">1. Specify the effect</h2>
 <p id="prompt">${brief}</p>
 <div class="row">${button('prompt', icon('copy') + ' Copy prompt', 'btn')}${link('agents/quickstart.md', 'Quickstart.md ↗')}${launch(4)}</div>
 ${codeSample(definitions(4, defaults).GE_Haste)}
 <h2 id="playtesting">2. Run the check</h2>
 <p>Extract the example and open its directory in a terminal. Use Node 24 or newer. The validator checks the entity files, then the runner grades scenario.json against a fresh controller.</p>
 <div class="row">${zip}${link(playDocs + 'playtest.md', 'Playtesting ↗')}</div>
 <pre>${installRuntime}
npx ugas-play validate .
node check.mjs</pre>
 <h2 id="grading">3. Interpret the grade</h2>
 <p>Haste starts one second into this test. It lasts three seconds, so the effect expires at exactly 4.0 s. The base stays at 4 m/s throughout.</p>
 <table><thead><tr><th>Time</th><th>State</th><th>Current Speed</th></tr></thead><tbody>${[
   ['0.0', 'Before activation', 4],
   ['3.9', 'Haste active', 6],
   ['4.0', 'Expires', 4],
   ['4.1', 'After expiry', 4],
 ]
   .map(([t, s, v]) => `<tr><td>${t} s</td><td>${s}</td><td>${v} m/s</td></tr>`)
   .join('')}</tbody></table>
 <p>Try changing the expected value at 3.9 s to 5. Run the checker again. Ask the agent for the first divergence, the observed value and the exact input that reproduces it. Restore the expectation to 6 before continuing.</p>
 <div class="row">${link(playDocs + 'grading.md', 'Grading ↗')}${link(playDocs + 'replay.md', 'Replay ↗')}</div>
 <h2>Agent resources</h2>
 ${skills.map(({ label, name, url }) => `<p>${link(url, label + ' ↗')} with <code>${name}</code></p>`).join('')}
 <div class="row">${link(docs + 'llms.txt', 'llms.txt')}${link(docs + 'llms-full.txt', 'llms-full.txt')}${link(consumerGuide, 'Consumption guide ↗')}${link('benchmarks/', 'Benchmarks')}</div>`,
  )
}
function libraries() {
  const command = (text) =>
    `<button class="command" data-action="command" title="Copy command"><code>${text}</code>${icon('copy')}</button>`
  return handbook(
    'libraries',
    'Integration',
    'Libraries',
    'Run the same UGAS definitions in an engine or a headless test. Choose a library and pin the package version before importing a pack.',
    `<h2 id="js">JavaScript / TypeScript</h2>
 <p>Install the runtime in your Node.js project or bundle it for the browser.</p>${command(installRuntime)}
 <p>Download and extract the chapter four test. Install the runtime in the extracted directory and run <code>node check.mjs</code>. Read the current Speed on each simulation step to drive movement.</p>
 <div class="row">${zip}${link('agents/#playtesting', 'Test guide')}${link(js, 'Source ↗')}${link(viewerGuide, 'Three.js viewer ↗')}</div>
 <h2 id="unity">Unity</h2><p>Use Unity 6000.3 or newer. In Package Manager choose Install package from Git URL and paste the link below.</p>${command(unityInstall)}
 <p>Choose Assets → UGAS → Import Spec Pack and select a genre folder. Bind the resulting controller assets to scene objects. Use the Wanderer’s current Speed for movement and the Health attribute for the HUD.</p>
 <div class="row">${link(unityManual, 'Unity manual ↗')}${link(unity, 'Source ↗')}${link(unityManual + 'llms.txt', 'Unity agent index ↗')}</div>
 <h2>Data formats</h2><p>Match your entities to the schema version supported by the runtime you install. The Journey export includes the versions in <code>journey.json</code>.</p>
 <div class="row">${link(specPackage, '@ugas/spec ↗')}${link(docs + 'versions.json', 'Version index ↗')}${link(playDocs + 'conformance.md', 'Conformance ↗')}</div>`,
  )
}
export const pages = {
  '': {
    key: 'home',
    html: (bench) => journey(icon, bench),
    title: 'Universal Gameplay Ability System',
    desc: 'Build a 3D action RPG with UGAS. Edit gameplay rules, inspect YAML and replay decisions in The Ember Sanctum.',
  },
  docs: {
    key: 'docs',
    html: learning,
    title: 'RPG learning path',
    desc: 'Learn UGAS by building an action RPG in 16 playable chapters.',
  },
  'docs/reference': {
    key: 'reference',
    html: reference,
    title: 'Concept reference',
    desc: 'Explore UGAS concepts with real examples, schemas and playable lessons.',
  },
  agents: {
    key: 'agents',
    html: agents,
    title: 'Agent guide',
    desc: 'Write, validate and grade a timed gameplay effect with an agent.',
  },
  libraries: {
    key: 'libraries',
    html: libraries,
    title: 'Libraries',
    desc: 'Install UGAS for JavaScript, TypeScript and Unity.',
  },
  benchmarks: {
    key: 'benchmarks',
    html: (bench) => modelSection(bench),
    title: 'Model benchmarks',
    desc: 'Published results of coding agents on gameplay data tasks.',
  },
}
