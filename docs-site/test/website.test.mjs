import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, statSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadGame, gradeScenario, runtimeInfo } from '@ugas/runtime'
import { objects, example, createMover, version } from '../src/rules.js'
import { pages } from '../src/pages.js'
import { pulseFiles, defaultRule, center } from '../src/pulse.js'
import { github, unityInstall, unityManual } from '../src/project.js'

test('all hosts double and return to their original speed at expiry', () => {
  for (const { base } of objects) {
    for (let seconds = 1; seconds <= 10; seconds++) {
      const mover = createMover(base, seconds)
      assert.equal(mover.speed, base)
      mover.activate()
      mover.tick(seconds - 0.5)
      assert.equal(mover.speed, 2 * base)
      mover.tick(0.5)
      assert.equal(mover.speed, base)
    }
  }
})

test('every downloadable conveyor example validates and passes the real grader', () => {
  for (let duration = 1; duration <= 10; duration++) {
    const files = example(duration)
    const inputs = Object.entries(files)
      .filter(([p]) => p.endsWith('yaml'))
      .map(([path, text]) => ({ path, text }))
    const { game, issues } = loadGame(inputs)
    assert.deepEqual(issues, [])
    const scenario = JSON.parse(files['scenario.json'])
    const result = gradeScenario(game, scenario)
    assert.equal(result.pass, true, JSON.stringify(result))
    scenario.expect[1].current.Speed = 9
    assert.equal(gradeScenario(game, scenario).pass, false)
  }
})

test('commands, briefs and exported games use the installed runtime and its spec', () => {
  const { version: runtime, spec } = runtimeInfo()
  const install = 'npm install @ugas/runtime@' + runtime
  const conveyor = example(4)
  const pulse = pulseFiles(defaultRule, center)
  assert.ok(pages.libraries.html().includes(install))
  assert.ok(pages.agents.html().includes(install))
  assert.ok(conveyor['README.md'].includes(install))
  assert.equal(JSON.parse(pulse['package.json']).dependencies['@ugas/runtime'], runtime)
  assert.equal(JSON.parse(pulse['trials.json']).version, 'v' + spec)
  for (const [name, file] of Object.entries({ ...conveyor, ...pulse })) {
    if (name.endsWith('.yaml')) assert.ok(file.includes('/v' + spec + '/schemas/'), name)
  }
})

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
    if (link === github) continue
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
  execFileSync(process.execPath, ['build.mjs', path], { cwd: process.cwd() })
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
  const review = readFileSync(join(dist, 'review/index.html'), 'utf8')
  assert.ok(review.includes('<base href="../"'))
  for (const file of ['review.js', 'review.css']) {
    assert.ok(review.includes('assets/' + file))
    assert.ok(existsSync(join(dist, 'assets', file)))
  }
  for (const scene of ['alpine', 'mesa', 'vault', 'pass']) {
    for (const suffix of ['', '-noire'])
      assert.ok(existsSync(join(dist, 'assets/scenes', scene + suffix + '.webp')))
  }
  const home = readFileSync(join(dist, 'index.html'), 'utf8')
  assert.ok(home.includes('data-page="home"'))
  assert.ok(home.includes('src="assets/home.js"'))
  assert.ok(existsSync(join(dist, 'assets/home.js')))
  const heist = readFileSync(join(dist, 'playground/heist/index.html'), 'utf8')
  assert.ok(heist.includes('src="assets/heist.js"'))
  assert.ok(existsSync(join(dist, 'assets/heist.js')))
  assert.ok(heist.includes('href="playground/heist/#casebook"'))
  assert.ok(heist.includes('id="harbor"'))
  for (const route of Object.keys(pages)) {
    const html = readFileSync(join(dist, route, 'index.html'), 'utf8')
    assert.doesNotMatch(html, /%%\w+%%/)
    assert.ok(html.includes('data-spec="/spec/"'), route)
    assert.ok(html.includes('href="/spec/">Full spec'), route)
  }
})

test('the targeting playground keeps the rule, results and exports in the playable section', () => {
  const playtest = pages['playground/targeting']
    .html()
    .match(/<section id="pulse"[^>]*>([\s\S]*?)<\/section>/)?.[1]
  assert.ok(playtest)
  for (const id of ['arena', 'range', 'live-rule', 'run-list', 'impact']) {
    assert.ok(playtest.includes(`id="${id}"`), id)
  }
  for (const action of ['copy', 'csv', 'pack', 'brief', 'sweep']) {
    assert.ok(playtest.includes(`data-pulse="${action}"`), action)
  }
  assert.ok(playtest.includes(`href="https://ugas.jbltx.com/${version}/schemas/gameplay_effect.json"`))
})

test('the new landing page keeps a direct path to the game and agent task', () => {
  const home = pages[''].html()
  assert.ok(home.includes('href="./#action"'))
  assert.ok(home.includes('href="agents/#playtesting"'))
  assert.ok(pages.playground.html().includes('href="playground/targeting/"'))
  for (const chapter of ['action', 'racing', 'puzzle', 'strategy'])
    assert.ok(home.includes('id="' + chapter + '"'))
  for (const image of ['genres', 'end']) assert.ok(existsSync('static/' + image + '.webp'))
  const guide = pages.agents.html()
  assert.equal(guide.match(/<h1\b/g).length, 1)
  assert.doesNotMatch(guide, /<aside|Agent manual/i)
  assert.ok(guide.includes('data-action="prompt"'))
  assert.ok(guide.includes('data-action="download"'))
  for (const id of ['validation', 'playtesting', 'grading', 'writing-rules', 'agent-skills'])
    assert.ok(guide.includes('id="' + id + '"'))
})

test('the hero and all four demos have matching Winter Frost and Noire artwork', () => {
  const pictures = pages[''].html().match(/<picture>.*?<\/picture>/gs) ?? []
  for (const image of ['main', 'arena', 'rally', 'board', 'fort']) {
    const picture = pictures.find((html) => html.includes(`src="assets/${image}.webp"`))
    assert.ok(picture?.includes(`srcset="assets/${image}-noire.webp"`), image)
    for (const suffix of ['', '-noire']) {
      const file = `static/${image}${suffix}.webp`
      assert.ok(existsSync(file), file)
    }
  }
})

test('touch driving includes all five controls available to keyboard players', () => {
  const keys = [...pages[''].html().matchAll(/<button data-key="(\w+)"/g)].map((match) => match[1])
  assert.deepEqual(keys.sort(), ['a', 'd', 's', 'shift', 'w'])
})
