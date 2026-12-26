import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadGame, gradeScenario, runtimeInfo } from '@ugas/runtime'
import { example, version, brief } from '../src/rules.js'
import { icon, masthead, pages } from '../src/pages.js'
import { unzipSync, strFromU8 } from 'fflate'
import { chapters, defaults } from '../src/quest/chapters.js'
import { definitions, files } from '../src/quest/definitions.js'
import { concepts, conceptId, learningIndex, experiments } from '../src/handbook.js'
import { github, unityInstall, unityManual } from '../src/project.js'

test('the Haste fixture is chapter four and its expectations catch incorrect behavior', () => {
  const pack = example()
  const inputs = files(definitions(4, defaults))
  for (const { path, text } of inputs) assert.equal(pack['entities/' + path], text)
  const { game, issues } = loadGame(inputs)
  assert.deepEqual(issues, [])
  const scenario = JSON.parse(pack['scenario.json'])
  assert.equal(gradeScenario(game, scenario).pass, true)
  scenario.expect[1].current.Speed = 5
  assert.equal(gradeScenario(game, scenario).pass, false)
})
test('the guide, prompt and command use the installed runtime and spec', () => {
  const { version: runtime, spec } = runtimeInfo()
  const install = 'npm install @ugas/runtime@' + runtime
  for (const page of [pages.libraries, pages.agents]) assert.ok(page.html().includes(install))
  assert.ok(pages.agents.html().includes(brief))
  assert.ok(brief.includes('v' + spec) && brief.includes(runtime))
  assert.ok(example()['README.md'].includes(install))
})
function checkSite(dist) {
  const root = readFileSync(join(dist, 'index.html'), 'utf8')
  assert.match(root, /href="journey\/" data-journey/)
  assert.match(root, /href="docs\/"/)
  assert.ok(root.includes('Universal<br>Gameplay<br>Ability System<span>.</span>'))
  assert.ok(
    root.includes(
      'An open gameplay spec and runtime library for any genre. Define rules in YAML or JSON, playtest them in 3D and replay every decision.',
    ),
  )
  for (const label of ['Play the demos', 'Read the spec', 'Three.js', '@ugas/runtime'])
    assert.ok(root.includes(label), label)
  for (const file of ['main.webp', 'main-noire.webp']) {
    const path = 'assets/' + file
    assert.ok(root.includes(path))
    assert.deepEqual(readFileSync(join(dist, path)), readFileSync(join('static', file)))
  }
  const page = readFileSync(join(dist, 'journey/index.html'), 'utf8')
  assert.match(page, /id="chapters"/)
  assert.match(page, /href="docs\/"/)
  for (const path of [
    'assets/quest/journey.js',
    'assets/quest/journey.css',
    'assets/sanctum/pilgrim.glb',
    'docs/reference/index.html',
  ])
    assert.ok(existsSync(join(dist, path)), path)
  const retired = /playground|heist|arcade|conveyor|pinball/i
  for (const route of Object.keys(pages)) {
    const html = readFileSync(join(dist, route, 'index.html'), 'utf8')
    assert.ok(!retired.test(html), route)
    if (route) assert.doesNotMatch(html, /red mesa|#racing|assets\/rally/i, route)
  }
  for (const file of [
    'rally.webp',
    'rally-noire.webp',
    'scenes/mesa.webp',
    'scenes/mesa-noire.webp',
    'scenes/slush.webp',
    'scenes/pavement.webp',
    'scenes/grit.webp',
    'scenes/models/coupe.glb',
  ])
    assert.deepEqual(readFileSync(join(dist, 'assets', file)), readFileSync(join('static', file)), file)
  for (const name of [
    'playground',
    'assets/heist.js',
    'assets/targeting.js',
    'assets/chunks/stages-2AZGC9PB.js',
    'assets/chunks/rally-W3BB31FU.js',
  ])
    assert.equal(existsSync(join(dist, name)), false)
  const pack = unzipSync(readFileSync(join(dist, 'agents/haste.zip')))
  for (const [path, text] of Object.entries(example())) assert.equal(strFromU8(pack[path]), text)
}

test('source links resolve in the monorepo and the Unity command matches its package', (t) => {
  // The downloadable website source also builds on its own.
  if (!existsSync('../SPEC.adoc')) return t.skip('Standalone website checkout')
  const manifest = JSON.parse(readFileSync('../packages/unity/package.json', 'utf8'))
  assert.equal(unityInstall, manifest.repository.url + '?path=' + manifest.repository.directory)
  assert.ok(pages.libraries.html().includes(unityInstall))
  assert.equal(unityManual, manifest.documentationUrl)
  const site = Object.values(pages)
    .map((page) => page.html())
    .join('\n')
  const links = new Set(
    Array.from(site.matchAll(/href="(https:\/\/github\.com\/jbltx\/[^"]+)"/g), (m) => m[1]),
  )
  for (const link of links) {
    if (link === github || link === github + '/releases/tag/benchmark/results') continue
    assert.ok(link.startsWith(github + '/'), link)
    const [, kind, branch, ...parts] = link.slice(github.length).split('#')[0].split('/')
    assert.equal(branch, 'main', link)
    const target = statSync(join('..', ...parts))
    assert.equal(kind, target.isFile() ? 'blob' : 'tree', link)
  }
})

test('release build respects the latest version, deep links and old versions', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'ugas-site-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const latest = 'v1.1.0'
  mkdirSync(join(path, version))
  mkdirSync(join(path, latest))
  const template = readFileSync('index.html', 'utf8')
  writeFileSync(
    join(path, 'index.html'),
    template
      .replace('%%LATEST_VERSION%%', latest)
      .replace('<!-- VERSION_ROWS -->', '<a href="' + version + '/">Archived spec</a>'),
  )
  mkdirSync(join(path, 'playground'))
  mkdirSync(join(path, 'assets/chunks'), { recursive: true })
  writeFileSync(join(path, 'assets/chunks/stages-2AZGC9PB.js'), 'stale')
  writeFileSync(join(path, 'assets/chunks/rally-W3BB31FU.js'), 'stale')
  writeFileSync(join(path, 'assets/heist.js'), 'stale')
  writeFileSync(join(path, version, 'SPEC.md'), 'preserved')
  execFileSync(process.execPath, ['build.mjs', path], { cwd: process.cwd() })
  checkSite(path)
  assert.equal(readFileSync(join(path, version, 'SPEC.md'), 'utf8'), 'preserved')
  assert.equal(existsSync(join(path, 'journey/art/index.html')), false)
  assert.equal(existsSync(join(path, 'review/index.html')), false)
  assert.equal(existsSync(join(path, 'assets/review.js')), false)
  const quickstart = readFileSync(join(path, 'agents/quickstart.md'), 'utf8')
  assert.ok(quickstart.includes(github + '/blob/main/packages/js/docs/playtest.md'))
  assert.ok(quickstart.includes('https://ugas.jbltx.com/' + version + '/SPEC.md'))
  for (const route of Object.keys(pages)) {
    const html = readFileSync(join(path, route, 'index.html'), 'utf8')
    assert.doesNotMatch(html, /%%\w+%%/)
    assert.ok(html.includes('https://ugas.jbltx.com/' + latest + '/'))
    assert.ok(html.includes('<base href="' + (route ? '../'.repeat(route.split('/').length) : './') + '">'))
    if (!route) assert.ok(html.includes('Archived spec'))
  }
})

test('PR previews open the game at the root and link to the bundled specification', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'ugas-preview-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  execFileSync(process.execPath, [join(process.cwd(), 'build.mjs'), '--preview'], { cwd: path })
  const dist = join(path, 'dist')
  const journey = readFileSync(join(dist, 'assets/quest/journey.js'), 'utf8')
  for (const id of ['brand', 'elixir']) {
    const thumbnail = readFileSync(`art/sanctum/${id}.webp`, 'base64')
    assert.ok(journey.includes('data:image/webp;base64,' + thumbnail), `Missing inventory image for ${id}`)
  }
  const review = readFileSync(join(dist, 'review/index.html'), 'utf8')
  assert.ok(review.includes('<base href="../"'))
  for (const file of ['review.js', 'review.css']) {
    assert.ok(review.includes('assets/' + file))
    assert.ok(existsSync(join(dist, 'assets', file)))
  }
  for (const scene of ['alpine', 'vault', 'pass']) {
    for (const suffix of ['', '-noire'])
      assert.ok(existsSync(join(dist, 'assets/scenes', scene + suffix + '.webp')))
  }
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  assert.ok(home.includes('data-page="home"'))
  assert.ok(home.includes('src="assets/home.js"'))
  assert.ok(existsSync(join(dist, 'assets/home.js')))
  checkSite(dist)
  assert.ok(existsSync(join(dist, 'journey/art/index.html')))
  for (const route of Object.keys(pages)) {
    const html = readFileSync(join(dist, route, 'index.html'), 'utf8')
    assert.doesNotMatch(html, /%%\w+%%/)
    assert.ok(html.includes('data-spec="/spec/"'), route)
    assert.ok(html.includes('href="/spec/">Full spec'), route)
  }
})

test('every lesson and reference entry has playable and searchable examples', () => {
  const path = pages.docs.html(),
    ref = pages['docs/reference'].html()
  for (const [i, c] of chapters.entries()) {
    const n = i + 1
    assert.ok(
      path.includes('id="chapter-' + n + '"') && path.includes('href="journey/?chapter=' + n + '"'),
      c.title,
    )
    assert.ok(learningIndex().some((row) => row[2] === 'docs/#chapter-' + n))
    assert.ok(definitions(n, defaults)[experiments[i][0]])
  }
  for (const [title, n, file] of concepts) {
    const id = conceptId(title)
    assert.ok(ref.includes('id="' + id + '"') && ref.includes('href="journey/?chapter=' + n + '"'), title)
    assert.ok(learningIndex().some((row) => row[2] === 'docs/reference/#' + id))
    assert.ok(definitions(n, defaults)[file])
  }
})
test('both themes include the original homepage illustration and four demo posters', () => {
  const html = pages[''].html()
  for (const name of ['The Ember', 'Phase Dash', 'Red Mesa', 'Gem Grove', 'Iron Pass'])
    assert.ok(html.includes(name))
  for (const key of ['main', 'arena', 'rally', 'board', 'fort']) {
    for (const suffix of ['', '-noire']) {
      const file = key + suffix + '.webp'
      assert.ok(html.includes('assets/' + file))
      assert.ok(existsSync('static/' + file))
    }
  }
})

test('the Red Mesa card links to the playable tire grip demo on the homepage', () => {
  const html = pages[''].html()
  const card = html.match(/<a href="\.\/#racing">[\s\S]*?<\/a>/)[0]
  assert.match(card, /Red Mesa/)
  const demo = html.match(/<section [^>]*id="racing">[\s\S]*?<\/section>/)[0]
  for (const id of ['terrain', 'grip', 'inspect', 'drive']) assert.ok(demo.includes(`id="${id}"`))
  assert.match(demo, /data-key="shift"/)
})

test('the Journey heading, launch button and chapter links share a section below the hero', () => {
  const [hero, journey, demos] = pages[''].html().match(/<section\b[^>]*>[\s\S]*?<\/section>/g)
  assert.match(hero, /class="runner"/)
  assert.doesNotMatch(hero, /data-journey|The Ember Sanctum/)
  assert.match(journey, /<h2[^>]*>The Ember Sanctum<\/h2>/)
  assert.match(journey, /href="journey\/" data-journey/)
  assert.deepEqual(
    [...journey.matchAll(/href="docs\/#chapter-(\d+)"/g)].map((match) => Number(match[1])),
    [1, 5, 9, 13],
  )
  assert.match(demos, /id="demos"/)
})

test('the website preserves the original Noire and Winter Frost palettes', () => {
  const css = readFileSync('src/site.css', 'utf8')
  const palette = (selector) => {
    const block = css.split(selector + ' {')[1].split('}')[0]
    return Object.fromEntries(
      [...block.matchAll(/--([\w-]+): (#[a-f0-9]+);/g)].map(([, key, value]) => [key, value]),
    )
  }
  const base = palette(':root')
  const colors = ({ paper, panel, ink, muted, line, accent, red, button, flame }) => [
    paper,
    panel,
    ink,
    muted,
    line,
    accent,
    red,
    button,
    flame,
  ]
  assert.deepEqual(colors(base), [
    '#0c0b0b',
    '#191817',
    '#faf9f6',
    '#bcb9b6',
    '#44413f',
    '#ff5729',
    '#ff5120',
    '#d8360a',
    '#e9380c',
  ])
  assert.deepEqual(colors({ ...base, ...palette("[data-theme='light']") }), [
    '#fff',
    '#f6f7f8',
    '#121416',
    '#505458',
    '#d6d9dc',
    '#c91e10',
    '#ff5120',
    '#d8360a',
    '#e9380c',
  ])
})

test('the appearance button uses only the sun and moon icons and keeps all three preferences', () => {
  const header = masthead('home')
  const trigger = header.match(/<button [^>]*popovertarget="themes"[^>]*>([\s\S]*?)<\/button>/)[1]
  assert.equal(trigger, icon('sun') + icon('moon'))
  for (const choice of ['light', 'dark', 'system'])
    assert.ok(header.includes(`data-theme-choice="${choice}"`))
})
