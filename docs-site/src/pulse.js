import { ControllerGroup, GameplayController } from '@ugas/runtime'
import { stringify } from 'yaml'
import { version, runtimeVersion } from './rules.js'
import site from '../package.json' with { type: 'json' }

// One unit per square. A host supplies only the positions and Color tags.
// Each press starts a fresh encounter, so the marks last until the scene resets.
export const games = [
  {
    name: 'Chess',
    verb: 'Knock out',
    past: 'knocked out',
    noun: 'pieces',
    reaction: 'A marked piece flies off the board.',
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
  },
  {
    name: 'Freight',
    verb: 'Lift',
    past: 'lifted',
    noun: 'crates',
    reaction: 'A marked crate rises into the crane.',
    red: [
      [-3, 0],
      [-1, 2],
      [2, -2],
      [1, 1],
      [0, -2],
    ],
    white: [
      [1, 0],
      [-2, -2],
      [3, 1],
      [-2, 3],
      [0, 3],
    ],
  },
  {
    name: 'Orbit',
    verb: 'Warp',
    past: 'warped',
    noun: 'ships',
    reaction: 'A marked ship jumps into hyperspace.',
    red: [
      [-3, -2],
      [1, -2],
      [2, 0],
      [3, 2],
      [-2, 1],
    ],
    white: [
      [-1, 0],
      [0, -3],
      [3, -2],
      [0, 2],
      [-2, 3],
    ],
  },
]
export const defaultRule = { radius: 2.5, redOnly: false }
export const center = [0, 0]
export const origins = Array.from({ length: 49 }, (_, i) => [(i % 7) - 3, Math.floor(i / 7) - 3])
export const square = ([x, z]) => String.fromCharCode(68 + x) + (4 - z)
export const pieces = (game) =>
  ['red', 'white'].flatMap((color) =>
    game[color].map(([x, z, kind], i) => ({
      id: color + '-' + (i + 1),
      color,
      kind: kind || game.name,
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

export function play(game, rule, origin) {
  return resolveShot(definition(rule), pieces(game), origin)
}
export function sweep(rule) {
  return games.map((game) => origins.map((origin) => play(game, rule, origin)))
}

// A portable reproduction. The Node script uses exactly the same resolution
// function as the browser. No three.js, canvas, or graphics device required.
export function pulseFiles(rule, origin, run = sweep(rule)) {
  const placements = games.map((game) => ({ game: game.name, targets: pieces(game) }))
  const inputs = { version, origin, placements, origins, expected: run }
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
const {placements,origins,expected,origin}=JSON.parse(readFileSync('trials.json','utf8'))
const files=['entities/pulse.yaml','entities/tags.yaml'].map(path=>({path,text:readFileSync(path,'utf8')}))
assert.deepEqual(loadGame(files).issues,[], 'Invalid gameplay data')
const effect=parse(files[0].text)
for (const [i,{game,targets}] of placements.entries()){
  const results=origins.map(aim=>resolveShot(effect,targets,aim))
  console.log(game, results.filter(r=>r.pass).length, 'clean shots of 49')
  console.log('Selected shot',origin,resolveShot(effect,targets,origin))
  for(const [j,result] of results.entries()){
    assert.deepEqual(result,expected[i][j],game+' at '+origins[j])
  }
}
console.log('All 147 outcomes match the saved observations.')
`,
    'README.md': `# Pulse · UGAS ${version}

With Node 24+, run npm install, npx ugas-play validate . and then
node check.mjs in this folder. Each of the 147
trials starts from a fresh group. A clean shot marks every red object and
no white objects. The test checks reproduction, so a faithfully replayed
miss is a passing observation.

## Agent task

Find the smallest radius from 1 through 4 in half-unit steps that gives
a clean center shot in all three layouts. You may edit area.requireTags
and area.radius in entities/pulse.yaml. Keep the anchors and colors fixed.
First reproduce the original results with node check.mjs. Then use
resolveShot with [0,0] to evaluate each candidate. Report the first
different target and the three final ID lists. The original expected
observations describe the unedited rule. Preserve them for comparison.
`,
  }
}
