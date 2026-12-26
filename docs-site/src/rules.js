import { runtimeInfo } from '@ugas/runtime'
import { defaults } from './quest/chapters.js'
import { definitions, files } from './quest/definitions.js'

const runtime = runtimeInfo()
export const version = 'v' + runtime.spec
export const runtimeVersion = runtime.version
export const installRuntime = 'npm install @ugas/runtime@' + runtimeVersion
export const brief = `Apply GE_Haste to the Wanderer at 1 s. Multiply Speed by 1.5 for 3 seconds. Keep base Speed at 4 m/s. Verify that current Speed is 4 at 0 s, 6 at 3.9 s, and 4 at 4.0 and 4.1 s. Use UGAS ${version} and @ugas/runtime ${runtimeVersion}. Return the YAML, the test and the grade. Report the first mismatched observation if the test fails.`

// Keep the agent exercise in lockstep with chapter four's default rules.
export function example() {
  const docs = definitions(4, defaults)
  const scenario = {
    id: 'G01-wanderer-haste',
    series: 'G',
    title: 'Haste expires and the Wanderer returns to base speed',
    spec: ['9.2'],
    pack: { name: 'sanctum', controller: 'Wanderer', attributes: ['Speed'] },
    timeline: [{ at: 1, apply: 'GE_Haste' }],
    duration: 5,
    expect: [
      [0, 4],
      [3.9, 6],
      [4, 4],
      [4.1, 4],
    ].map(([at, Speed]) => ({ check: 'state', at, current: { Speed } })),
  }
  return {
    ...Object.fromEntries(files(docs).map(({ path, text }) => ['entities/' + path, text])),
    'scenario.json': JSON.stringify(scenario, null, 2),
    'check.mjs': `import { gradeScenarioDir } from '@ugas/runtime/node'
import { readFileSync } from 'node:fs'
const result = gradeScenarioDir('.', JSON.parse(readFileSync('scenario.json', 'utf8')), { trace: true })
console.log(JSON.stringify(result, null, 2))
if (!result.pass) process.exitCode = 1
`,
    'README.md': `# Chapter 4 · Haste

${brief}

Extract this folder and run the commands below with Node 24 or newer.

    ${installRuntime}
    npx ugas-play validate .
    node check.mjs

The scenario starts one second before the effect. The timestamps use the scenario clock. To test a failure, change the expected Speed at 3.9 seconds to 5 and run the checker again.
`,
  }
}
