import { ControllerGroup, GameplayController } from '@ugas/runtime'
import { stringify } from 'yaml'
import { version, runtimeVersion } from './rules.js'
import site from '../package.json' with { type: 'json' }

// Every version starts from this board. One world unit equals one square.
const setup = {
  red: [
    [-2, 0, 'rook'],
    [-1, -1, 'pawn'],
    [1, -2, 'queen'],
    [2, 1, 'bishop'],
    [0, 2, 'pawn'],
  ],
  white: [
    [-1, 1, 'king'],
    [-3, -2, 'pawn'],
    [3, -2, 'rook'],
    [2, -1, 'pawn'],
    [2, 3, 'pawn'],
  ],
}
export const defaultRule = { radius: 2.5, redOnly: false }
export const center = [0, 0]
export const origins = Array.from({ length: 49 }, (_, i) => [(i % 7) - 3, Math.floor(i / 7) - 3])
export const square = ([x, z]) => String.fromCharCode(68 + x) + (4 - z)
export const pieces = ['red', 'white'].flatMap((color) =>
  setup[color].map(([x, z, kind], i) => ({
    id: color + '-' + (i + 1),
    color,
    kind,
    anchor: [x, 0, z],
    tag: color === 'red' ? 'Color.Red' : 'Color.White',
  })),
)

export function definition({ radius, redOnly }) {
  return {
    $schema: `https://ugas.jbltx.com/${version}/schemas/gameplay_effect.json`,
    name: 'Pulse',
    durationPolicy: 'Infinite',
    grantedTags: ['State.Marked'],
    area: { shape: 'Sphere', radius, requireTags: redOnly ? ['Color.Red'] : [] },
  }
}

export function resolveShot(effect, targets, [x, z]) {
  const group = new ControllerGroup()
  const source = new GameplayController({ group, attributes: [], effects: [effect] })
  const units = targets.map(
    ({ anchor, tag }) => new GameplayController({ group, attributes: [], anchor, ownedTags: [tag] }),
  )
  source.applyEffectInArea(effect.name, { worldOrigin: [x, 0, z] })
  const marked = targets.filter((_, index) => units[index].tagCount('State.Marked') > 0)
  const red = marked.filter((t) => t.color === 'red').length
  const white = marked.length - red
  const missed = targets.filter((t) => t.color === 'red').length - red
  return { ids: marked.map((t) => t.id), red, white, missed, pass: !missed && !white }
}

export function play(rule, origin) {
  return resolveShot(definition(rule), pieces, origin)
}

export function benchmark(rule) {
  const effect = definition(rule)
  const shots = origins.map((origin) => resolveShot(effect, pieces, origin))
  return {
    shots,
    friendly: shots.filter((s) => s.white > 0).length,
    clean: shots.filter((s) => s.pass).length,
    redHits: shots.reduce((total, s) => total + s.red, 0),
  }
}

export const historyLimit = 12
export function restoreEdits(json) {
  const edits = JSON.parse(json || '[]')
  if (!Array.isArray(edits)) return []
  return edits
    .slice(-historyLimit)
    .filter(
      (edit) =>
        edit &&
        Number.isSafeInteger(edit.id) &&
        edit.id > 0 &&
        edit.id < 1e9 &&
        typeof edit.rule?.redOnly === 'boolean' &&
        Number.isInteger(edit.rule.radius * 2) &&
        typeof edit.rule.radius === 'number' &&
        edit.rule.radius >= 1 &&
        edit.rule.radius <= 4 &&
        Number.isFinite(edit.time) &&
        edit.time > 0 &&
        edit.time < 8640000000000000,
    )
}

export function historyCsv(runs) {
  return (
    [
      'revision,recorded_utc,radius,red_only,shots,shots_hitting_white,clean_shots,red_pieces_hit',
      ...runs.map(({ id, time, rule, result }) =>
        [
          id,
          time ? new Date(time).toISOString() : '',
          rule.radius,
          rule.redOnly,
          result.shots.length,
          result.friendly,
          result.clean,
          result.redHits,
        ].join(','),
      ),
    ].join('\n') + '\n'
  )
}

// A portable reproduction. The Node script uses exactly the same resolution
// function as the browser. No three.js, canvas, or graphics device required.
export function pulseFiles(rule, origin) {
  const inputs = {
    version,
    origin,
    pieces,
    origins,
    expected: benchmark(rule).shots,
    original: definition(defaultRule),
  }
  return {
    'entities/pulse.yaml': stringify(definition(rule)),
    'entities/tags.yaml': stringify({
      $schema: `https://ugas.jbltx.com/${version}/schemas/gameplay_tag.json`,
      name: 'PulseTags',
      tags: ['State.Marked', 'Color.Red', 'Color.White'],
    }),
    'trials.json': JSON.stringify(inputs, null, 2),
    'package.json': JSON.stringify(
      {
        private: true,
        type: 'module',
        dependencies: { '@ugas/runtime': runtimeVersion, yaml: site.dependencies.yaml },
      },
      null,
      2,
    ),
    'check.mjs': `import { ControllerGroup, GameplayController, loadGame } from '@ugas/runtime'
import {readFileSync} from 'node:fs'
import {parse} from 'yaml'
import assert from 'node:assert/strict'
const resolveShot = ${typeof __PULSE_RUNNER__ === 'string' ? __PULSE_RUNNER__ : resolveShot.toString()}
const {pieces,origins,expected,origin,original}=JSON.parse(readFileSync('trials.json','utf8'))
const files=['entities/pulse.yaml','entities/tags.yaml'].map(path=>({path,text:readFileSync(path,'utf8')}))
assert.deepEqual(loadGame(files).issues,[], 'Invalid gameplay data')
const effect=parse(files[0].text)
for (const [label,rule] of [['Original', original], ['Selected',effect]]){
  const results=origins.map(aim=>resolveShot(rule,pieces,aim))
  console.log(label, results.filter(r=>r.white).length, 'shots hit white,', results.filter(r=>r.pass).length, 'clean shots of 49')
  console.log('Selected shot',origin,resolveShot(rule,pieces,origin))
  if (label==='Selected') for(const [j,result] of results.entries()){
    assert.deepEqual(result,expected[j],'Shot at '+origins[j])
  }
}
console.log('All 49 outcomes match the saved observations.')
`,
    'README.md': `# Pulse · UGAS ${version}

With Node 24+, run npm install, npx ugas-play validate . and then
node check.mjs in this folder. Every shot starts with a fresh board.
The runner compares the original rule and your selected version.
It verifies all 49 selected outcomes, including misses, against trials.json.

## Agent task

Reproduce the saved outcomes first. Then test candidate rules in memory
using resolveShot with the same pieces and 49 origins. Change only
area.requireTags and area.radius. Find the smallest radius from 1 to 4 in
half-unit steps that clears all five reds from at least three squares
without hitting a white piece anywhere. Report the before and after
counts and the first square where the marked IDs change. Keep the saved
observations intact so the original test remains replayable.
`,
  }
}
