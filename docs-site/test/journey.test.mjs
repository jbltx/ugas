import { test } from 'node:test'
import assert from 'node:assert/strict'
import { boardGame, cascade, dash, defense, scoring, tires } from '../src/scenarios.js'
import { modelSection } from '../src/benchmarks.js'

test('damage subtracts from Health and never crosses zero', () => {
  assert.deepEqual([0, 20, 40, 60].map(dash), [40, 20, 0, 0])
})
test('the surface channel does not remove or stack the tire upgrade', () => {
  const surface = tires()
  for (const mud of [false, true, true, false, false, true]) {
    const { grip, maxSpeed } = surface(mud)
    assert.equal(grip.toFixed(2), mud ? '0.44' : '1.10')
    assert.equal(maxSpeed, mud ? 220 : 250)
  }
})
test('the two actual swaps give the worked cascade, spending only two moves', () => {
  const game = boardGame()
  assert.equal(game.play(1, 9), null)
  const a = game.play(1, 7)
  game.stats.advance(1)
  const b = game.play(15, 21)
  assert.deepEqual([...a, ...b], cascade())
  assert.deepEqual(
    cascade().map((e) => e.points),
    [100, 200, 600],
  )
  assert.equal(game.stats.score, 900)
  assert.equal(game.stats.moves, 23)
  assert.deepEqual(
    cascade().map((e) => e.hits.length),
    [3, 3, 3],
  )
})
test('cascade settles immediately but combo expires at 2.5 seconds', () => {
  const game = scoring()
  game.match(false)
  game.match(true)
  game.settle()
  game.advance(2.5)
  assert.equal(game.match(false).points, 100)
  for (let n = 0; n < 25; n++) assert.ok(game.move())
  assert.equal(game.move(), false)
})
test('build order replays at fixed ticks, with income before costs', () => {
  const a = defense('build'),
    b = defense('train')
  assert.deepEqual(a, defense('build'))
  assert.deepEqual(b, defense('train'))
  assert.deepEqual(a.start, { Build: 10, Train: 15 })
  assert.deepEqual(b.start, { Train: 0, Build: 15 })
  assert.deepEqual(a.ready, { Build: 30, Train: 30 })
  assert.deepEqual(b.ready, { Train: 15, Build: 35 })
  assert.deepEqual(a.frames[25], { t: 25, minerals: 100, supply: 3 })
  assert.equal(a.frames[9].minerals, 140)
  assert.equal(a.frames[10].minerals, 0)
})
test('the empty state stays off the homepage. Only non-preview reports are accepted', () => {
  const data = { format: 'ugas-benchmark/site@1', preview: false, leaderboard: [] }
  assert.equal(modelSection(data, true), '')
  assert.match(modelSection(data), /No results published/)
  assert.throws(() => modelSection({ ...data, preview: true }))
  assert.throws(() => modelSection({ ...data, format: 'unstable' }))
})
test('the official denominator excludes runner failures. Config text is escaped and missing values stay missing', () => {
  const row = {
    config: '<demo> %%SPEC_BASE%%',
    runs: 5,
    pass_rate: { numerator: 2, denominator: 3 },
    median_cost_usd: 0,
    median_tokens: 319004.5,
    median_wall_time_s: null,
  }
  const report = {
    format: 'ugas-benchmark/site@1',
    preview: false,
    leaderboard: [row, { ...row, config: 'none', pass_rate: { numerator: 0, denominator: 0 } }],
  }
  const view = modelSection(report)
  assert.match(view, /66.7%/)
  assert.match(view, /2 \/ 3/)
  assert.match(view, /&lt;demo&gt;/)
  assert.match(view, /\$0</)
  assert.match(view, /report\/data.json/)
  assert.match(view, />319,005</)
  assert.match(view, /href="https:\/\/github.com\/jbltx\/ugas\/releases\/tag\/benchmark\/results"/)
  assert.doesNotMatch(view, /<demo>|%%SPEC_BASE%%|NaN|Infinity/)
  assert.match(modelSection(report, true), /All results/)
})
