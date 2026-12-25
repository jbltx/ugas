import { GameplayController } from '@ugas/runtime'
import { version } from './rules.js'

export const moves = ['Swap', 'Jam', 'Decoy']
export const targets = ['Bridge camera', 'Harbor gate']
export const initial = { move: 1, target: 0, duration: 4, radius: 45 }
export const ruleset = 'harbor-1'
export function validPlan(p) {
  return (
    !!p &&
    [0, 1, 2].includes(p.move) &&
    [0, 1].includes(p.target) &&
    Number.isInteger(p.duration) &&
    p.duration >= 1 &&
    p.duration <= 6 &&
    Number.isInteger(p.radius) &&
    p.radius >= 15 &&
    p.radius <= 65
  )
}
// Integer PRNG. Separate streams of driver inputs are shared by all strategies.
function driver(seed) {
  let state = ((seed + 1) * 2654435761) >>> 0
  const next = (n) => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) % n
  }
  return [0, 1].map((i) => ({
    arrive: 10 + next(37),
    distance: 12 + next(40),
    detect: next(100) < [52, 25][i],
    fooled: next(100),
    watchdog: next(100),
  }))
}
export function field(plan) {
  return {
    $schema: 'https://ugas.jbltx.com/' + version + '/schemas/gameplay_effect.json',
    name: moves[plan.move] + 'Field',
    durationPolicy: 'HasDuration',
    duration: plan.duration,
    modifiers: [{ attribute: 'Range', operation: 'Override', magnitude: plan.radius }],
  }
}
// Sample one shared UGAS effect at the same fixed steps for every driver.
// The host resolves range, detection and watchdog logic at each checkpoint.
function coverage(plan) {
  if (!plan) return []
  const gc = new GameplayController({ attributes: [{ name: 'Range', baseValue: 0 }], effects: [field(plan)] })
  gc.applyEffect(moves[plan.move] + 'Field')
  return Array.from({ length: 7 }, (_, i) => {
    if (i) gc.advance(1)
    return gc.currentValue('Range')
  })
}
export function batch(plan, first = 1, size = 100) {
  const ranges = coverage(plan)
  const runs = Array.from({ length: size }, (_, i) => {
    const seed = first + i
    const trace = []
    let failed = null
    for (const [index, sensor] of driver(seed).entries()) {
      const target = targets[index]
      const range = plan?.target === index ? ranges[Math.floor(sensor.arrive / 10)] : 0
      let result = sensor.detect ? 'Detected' : 'Clear'
      if (range && sensor.distance <= range) {
        const success = [index === 1 ? 100 : 78, 100, 88][plan.move]
        const risk = Math.max(0, plan.duration - 4) * [11, 28, 6][plan.move] + Math.max(0, range - 45)
        if (sensor.watchdog < risk) result = 'Watchdog alarm'
        else if (sensor.fooled < success) result = moves[plan.move] + ' worked'
      }
      trace.push({ target, arrival: sensor.arrive / 10, distance: sensor.distance, range, result })
      if (result === 'Detected' || result === 'Watchdog alarm') {
        failed = index
        break
      }
    }
    return { seed, trace, failed }
  })
  return { runs, escaped: runs.filter((r) => r.failed === null).length }
}
export const forecast = (plan) => batch(plan, 1001, 100).escaped
export const baseline = batch(null)
export function firstDifference(a, b) {
  return (
    a.trace.find((step, i) => step.result !== b.trace[i]?.result || step.range !== b.trace[i]?.range)
      ?.target || 'Identical observations'
  )
}
