import { ControllerGroup, GameplayController } from '@ugas/runtime'
import { convoyPose, deliveryPose, pulseTravel, scouts, waveInterval } from './motion.js'

export const field = { x: 4.085, z: 1.755, radius: 2.05 }
export const waveSize = 8

// Use a separate group for visual tags. The commander record remains immutable.
// Sample anchors at each pulse and store the results so that seeking never
// advances a controller or depends on which frames were previously drawn.
function markedAt(time, build, zone, cleared) {
  const group = new ControllerGroup()
  const effect = {
    name: 'PassPulse',
    durationPolicy: 'Infinite',
    grantedTags: ['State.Marked'],
    area: { shape: 'Sphere', radius: zone.radius, requireTags: ['Team.Convoy'] },
  }
  const source = new GameplayController({ group, attributes: [], effects: [effect] })
  const actors = []
  cleared.forEach((end, index) => {
    if (time >= end) return
    const { x, z } = convoyPose(time, index, build)
    const unit = new GameplayController({
      group,
      attributes: [],
      anchor: [x, 0, z],
      ownedTags: ['Team.Convoy'],
    })
    actors.push({ unit, index })
  })
  source.applyEffectInArea(effect.name, { worldOrigin: [zone.x, 0, zone.z] })
  return actors.filter(({ unit }) => unit.tagCount('State.Marked')).map(({ index }) => index)
}

const tracks = new WeakMap()
export function passReplay(ready) {
  if (!tracks.has(ready)) tracks.set(ready, recordPulses(ready))
  return tracks.get(ready)
}

function recordPulses(ready) {
  const cleared = Array(waveSize).fill(Infinity)
  const pulses = []
  for (let n = 0; n <= waveSize / 2; n++) {
    const start = ready.Build + n * waveInterval
    const at = start + pulseTravel
    if (at > 40) break
    const marked = markedAt(at, ready.Build, field, cleared)
    pulses.push({ start, at, marked })
    // The opening pulse lights the approaching group. Subsequent pulses
    // dissolve the marked models together, leaving room for the next row.
    if (n > 0) for (const i of marked) cleared[i] = at
  }
  const support = [...scouts, null].map((scout, index) => {
    const events = []
    const begin = scout ? 14 + index * 0.48 : ready.Train
    for (let start = begin; start <= 40; start += 1.13) {
      const origin = scout ?? deliveryPose(start, ready.Train)
      const zone = { ...origin, radius: scout ? 4.42 : 5.12 }
      const marked = markedAt(start, ready.Build, zone, cleared)
      if (marked.length) events.push({ start, marked })
    }
    return events
  })
  return { pulses, support, cleared }
}
