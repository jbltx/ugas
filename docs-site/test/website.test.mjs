import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadGame, gradeScenario } from '@ugas/runtime'
import { objects, example, createMover, version } from '../src/rules.js'
import { batch, forecast, initial, baseline, field, firstDifference } from '../src/simulation.js'
import { pages } from '../src/pages.js'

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

test('field data validates for all cards', () => {
  for (const move of [0, 1, 2]) {
    const fixture = example(4)
    const files = [
      { path: 'field.yaml', text: JSON.stringify(field({ ...initial, move })) },
      { path: 'motion.yaml', text: fixture['entities/motion.yaml'].replace('Speed', 'Range') },
    ]
    assert.deepEqual(loadGame(files).issues, [])
  }
})

test('the forecast and trials use different seeds and reproduce any driver', () => {
  assert.equal(forecast(initial), 66)
  assert.equal(baseline.escaped, 40)
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map((duration) => batch({ ...initial, duration }).escaped),
    [40, 49, 61, 68, 51, 33],
  )
  for (const move of [0, 1, 2]) {
    for (const target of [0, 1]) {
      const plan = { ...initial, move, target }
      const { runs } = batch(plan)
      for (const run of runs) {
        assert.deepEqual(run, batch(plan, run.seed, 1).runs[0])
        if (run.failed !== baseline.runs[run.seed - 1].failed)
          assert.notEqual(firstDifference(run, baseline.runs[run.seed - 1]), 'Identical observations')
      }
    }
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
  for (const route of Object.keys(pages)) {
    const html = readFileSync(join(path, route, 'index.html'), 'utf8')
    assert.doesNotMatch(html, /%%\w+%%/)
    assert.ok(html.includes('https://ugas.jbltx.com/' + latest + '/'))
    assert.ok(html.includes('<base href="' + (route ? '../'.repeat(route.split('/').length) : './') + '">'))
    if (!route) assert.ok(html.includes('Archived spec'))
  }
})
