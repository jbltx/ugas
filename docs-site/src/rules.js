import { GameplayController, runtimeInfo } from '@ugas/runtime'
import { stringify } from 'yaml'

// The downloadable fixture and the live example run against this same schema.
const runtime = runtimeInfo()
export const version = 'v' + runtime.spec
export const runtimeVersion = runtime.version
export const installRuntime = 'npm install @ugas/runtime@' + runtimeVersion
const entity = (type, name, fields) => ({
  $schema: `https://ugas.jbltx.com/${version}/schemas/${type}.json`,
  name,
  ...fields,
})
export const objects = [
  { name: 'Racer', base: 35, label: 'Racing' },
  { name: 'Conveyor', base: 5, label: 'Conveyor' },
  { name: 'Pinball', base: 8, label: 'Pinball' },
]

export function boost(seconds) {
  return entity('gameplay_effect', 'SpeedBoost', {
    durationPolicy: 'HasDuration',
    duration: seconds,
    modifiers: [{ attribute: 'Speed', operation: 'Multiply', magnitude: 2 }],
  })
}

export function createMover(base, seconds) {
  const gc = new GameplayController({
    attributes: [{ name: 'Speed', baseValue: base }],
    effects: [boost(seconds)],
  })
  return {
    get speed() {
      return gc.currentValue('Speed')
    },
    activate() {
      gc.applyEffect('SpeedBoost')
    },
    tick(dt) {
      gc.advance(dt)
    },
  }
}

export function brief(seconds) {
  return `Apply a temporary ×2 speed multiplier to the conveyor for ${seconds} s. Its base Speed must remain 5 m/s.
Verify 5 m/s before activation, 10 m/s at ${seconds - 0.1} s and 5 m/s again at ${seconds + 0.1} s.
Use UGAS ${version} and @ugas/runtime ${runtimeVersion}. Validate the entity files, run the test and report expected and observed values. Include the input files to reproduce the result.`
}

export function example(seconds) {
  const set = entity('attribute_set', 'Motion', {
    attributes: [{ name: 'Speed', defaultBaseValue: 5, min: 0 }],
  })
  const belt = entity('gameplay_controller', 'Conveyor', {
    ownerActor: { actorType: 'Conveyor' },
    attributeSets: ['Motion'],
  })
  const scenario = {
    id: 'G01-conveyor-boost',
    series: 'G',
    title: 'The conveyor returns to base speed',
    spec: ['9.2'],
    pack: { name: 'conveyor', controller: 'Conveyor', attributes: ['Speed'] },
    timeline: [{ at: 1, apply: 'SpeedBoost' }],
    duration: seconds + 2,
    expect: [
      { at: 0, current: { Speed: 5 } },
      { at: seconds + 0.9, current: { Speed: 10 } },
      { at: seconds + 1, current: { Speed: 5 } },
      { at: seconds + 1.1, current: { Speed: 5 } },
    ].map((check) => ({ check: 'state', ...check })),
  }
  return {
    'entities/boost.yaml': stringify(boost(seconds)),
    'entities/motion.yaml': stringify(set),
    'entities/belt.yaml': stringify(belt),
    'scenario.json': JSON.stringify(scenario, null, 2),
    'check.mjs': `import { gradeScenarioDir } from '@ugas/runtime/node'
import { readFileSync } from 'node:fs'
const result = gradeScenarioDir('.',JSON.parse(readFileSync('scenario.json', 'utf8')), {trace:true})
console.log(JSON.stringify(result,null,2))
if (!result.pass) process.exitCode = 1
`,
    'README.md': `# Conveyor playtest

${brief(seconds)}

In this directory, using Node 24 or newer, run

    ${installRuntime}
    npx ugas-play validate .
    node check.mjs

The effect starts at simulation time 1 s. The checks use absolute simulation times, including an observation exactly at expiry. The runner prints a replayable grade to stdout.
`,
  }
}
