import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { center, defaultRule, games, origins, pieces, play, pulseFiles, sweep } from '../src/pulse.js'
import { loadGame } from '@ugas/runtime'
import { base, model } from '../src/models.js'

test('the first edit saves the king without changing the origin or radius', () => {
  const initial = play(games[0], defaultRule, center)
  assert.equal(initial.white, 2)
  assert.ok(initial.ids.includes('white-1'))
  const rule = { ...defaultRule, redOnly: true }
  const after = games.map((g) => play(g, rule, center))
  assert.equal(after[0].red, initial.red)
  assert.deepEqual(
    after.map((r) => r.white),
    [0, 0, 0],
  )
  assert.deepEqual(
    after.map((r) => r.pass),
    [true, false, false],
  )
  assert.deepEqual(
    games.map((g) => play(g, { ...rule, radius: 3 }, center).pass),
    [true, true, false],
  )
  assert.ok(games.every((g) => play(g, { ...rule, radius: 4 }, center).pass))
})

test('all layouts and aim points agree with the sphere boundary and color filter', () => {
  for (const redOnly of [true, false]) {
    for (let radius = 1; radius <= 4; radius += 0.5) {
      const all = sweep({ radius, redOnly })
      games.forEach((g, i) =>
        origins.forEach(([x, z], j) => {
          const inside = pieces(g).filter(
            (t) =>
              (!redOnly || t.color === 'red') &&
              (t.anchor[0] - x) ** 2 + (t.anchor[2] - z) ** 2 <= radius ** 2,
          )
          assert.deepEqual(
            all[i][j].ids,
            inside.map((t) => t.id),
          )
        }),
      )
    }
  }
})

test('each game has a 3D platform and a distinct mesh for every target', () => {
  for (const game of games) {
    assert.ok(base(game.name).children.length > 0)
    const models = pieces(game).map(model)
    assert.equal(new Set(models).size, 10)
    for (const part of models.flatMap((g) => g.children)) {
      part.geometry.computeBoundingSphere()
      assert.ok(Number.isFinite(part.geometry.boundingSphere.radius))
    }
  }
})

test('standalone agent pack validates and reproduces the saved observations', (t) => {
  const folder = mkdtempSync(join(process.cwd(), 'dist-test-'))
  mkdirSync(join(folder, 'entities'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  for (const redOnly of [true, false]) {
    const files = pulseFiles({ radius: 4, redOnly }, [1, 2])
    for (const [path, text] of Object.entries(files)) writeFileSync(join(folder, path), text)
    const inputs = ['entities/tags.yaml', 'entities/pulse.yaml'].map((path) => ({ path, text: files[path] }))
    assert.deepEqual(loadGame(inputs).issues, [])
    const output = execFileSync(process.execPath, ['check.mjs'], { cwd: folder, encoding: 'utf8' })
    assert.match(output, /All 147 outcomes match/)
  }
})
