import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  benchmark,
  center,
  defaultRule,
  historyCsv,
  origins,
  pieces,
  play,
  pulseFiles,
  restoreEdits,
} from '../src/pulse.js'
import { loadGame } from '@ugas/runtime'
import { base, model } from '../src/models.js'

test('replaying the same aim points isolates the effect of a balance edit', () => {
  const original = benchmark(defaultRule)
  const fix = { ...defaultRule, redOnly: true }
  const edited = benchmark(fix)
  const widened = benchmark({ ...fix, radius: 4 })
  assert.deepEqual(
    [original, edited, widened].map((r) => [r.friendly, r.clean, r.redHits]),
    [
      [47, 0, 93],
      [0, 1, 93],
      [0, 12, 167],
    ],
  )
  assert.ok(play(defaultRule, center).ids.includes('white-1'))
  assert.ok(play(fix, center).pass)
  original.shots.forEach((shot, i) => {
    assert.deepEqual(
      edited.shots[i].ids,
      shot.ids.filter((id) => id.startsWith('red-')),
    )
  })
  assert.deepEqual(benchmark(defaultRule), original)
})

test('every aim point agrees with the sphere boundary and target filter', () => {
  for (const redOnly of [true, false]) {
    for (let radius = 1; radius <= 4; radius += 0.5) {
      const { shots } = benchmark({ radius, redOnly })
      origins.forEach(([x, z], j) => {
        const inside = pieces.filter(
          (t) =>
            (!redOnly || t.color === 'red') && (t.anchor[0] - x) ** 2 + (t.anchor[2] - z) ** 2 <= radius ** 2,
        )
        assert.deepEqual(
          shots[j].ids,
          inside.map((t) => t.id),
        )
      })
    }
  }
})

test('local history restores the last twelve edits and exports measured scores', () => {
  const runs = Array.from({ length: 16 }, (_, i) => ({
    id: i + 1,
    time: 1000 + i,
    rule: { radius: 3, redOnly: true },
  }))
  const restored = restoreEdits(JSON.stringify(runs))
  assert.deepEqual(restored, runs.slice(-12))
  assert.deepEqual(restoreEdits('[null,{},{"rule":{"radius":50}}]'), [])
  assert.equal(
    historyCsv(restored.map((r) => ({ ...r, result: benchmark(r.rule) })))
      .split('\n')
      .at(-2),
    '16,1970-01-01T00:00:01.015Z,3,true,49,0,3,117',
  )
})

test('the board has one independently positioned model per piece', () => {
  assert.ok(base().children.length > 0)
  const models = pieces.map(model)
  assert.equal(new Set(models).size, 10)
  for (const part of models.flatMap((g) => g.children)) {
    part.geometry.computeBoundingSphere()
    assert.ok(Number.isFinite(part.geometry.boundingSphere.radius))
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
    assert.match(output, /All 49 outcomes match/)
  }
})
