// Visual offsets only. The board runtime supplies all post-collapse gem types.
export function dropDistances(hits) {
  const fall = Array(36).fill(0)
  for (let x = 0; x < 6; x++) {
    let to = 30 + x
    for (let from = to; from >= 0; from -= 6) {
      if (hits.includes(from)) continue
      fall[to] = (to - from) / 6
      to -= 6
    }
    const fresh = Math.floor(to / 6) + 1
    for (; to >= 0; to -= 6) fall[to] = fresh
  }
  return fall
}

const clamp = (x) => Math.max(0, Math.min(1, x))
function ease(t, a, b) {
  const u = clamp((t - a) / (b - a))
  return u * u * (3 - 2 * u)
}

export const impactTime = 0.92
export const dashDuration = 2.14
// Map presentation time onto the generated 60 fps take. Both root movement
// and joint playback pause briefly on the frame that applies GE_DashHit.
const timing = [
  [0, 0],
  [0.24, 0.48],
  [0.51, 0.96],
  [0.64, 1.21],
  [0.74, 1.4],
  [impactTime, 1.98],
  [0.98, 1.98],
  [1.14, 2.55],
  [1.21, 2.71],
  [1.34, 2.94],
  [1.84, 3.71],
  [dashDuration, 3.97],
]
function clipTime(t) {
  const i = timing.findIndex(([at]) => at > t)
  if (i === 0) return 0
  if (i < 0) return timing.at(-1)[1]
  const [t0, a] = timing[i - 1]
  const [t1, b] = timing[i]
  return a + ((t - t0) / (t1 - t0)) * (b - a)
}

export function dashPose(time, aspect) {
  const span = 5 * aspect
  const start = -Math.min(3.65, span * 0.26)
  const target = Math.min(2.82, span * 0.25)
  const contact = target - 2.18
  const finish = target + 2.08
  const hit = time - impactTime
  const sample = clipTime(time)
  const windup = -0.24 * ease(time, 0.26, 0.48) + 0.24 * ease(time, 0.48, 0.6)
  const launch = clamp((time - 0.6) / (impactTime - 0.6))
  const land = clamp((time - 0.98) / 0.27)
  const x =
    start + windup + (contact - start) * launch ** 1.48 + (finish - contact) * (1 - (1 - land) ** 1.45)
  const cameraX = Math.max(0, finish + 2.34 - span * 0.5) * ease(time, 0.81, 1.36)
  const drive = ease(time, 0.48, 0.79) * (1 - ease(time, 1.15, 1.68))
  const lift = 0.47 * ease(time, 0.63, 0.76) * (1 - ease(time, 1.08, 1.2))
  const eyeY = 1.55 + 0.53 * ease(time, 0.27, 0.83)
  return { x, sample, lift, drive, target, eyeY, hit, cameraX }
}

// The oblique camera projects one metre of road depth to 0.6 screen units.
// Stagger the lanes in depth, and stop the lead walker clear of both scouts.
// All positions are presentation-only and can be sampled in either time order.
export const waveInterval = 1.94
export const pulseTravel = 0.26
export function convoyPose(time, index, build = 30) {
  const approach = Math.max(0, 32 - time) * 0.296
  // The column advances into the cleared space one row at a time.
  const advance = Math.max(0, (time - build - waveInterval - pulseTravel) / waveInterval)
  const row = Math.max(0, Math.floor(index / 2) - advance)
  const lane = index % 2
  return {
    x: 3.51 + approach + row * 1.93 + lane * 1.15,
    z: 0.48 - approach * 0.59 - row * 1.49 + lane * 2.55,
    walking: approach > 0 || (advance > 0 && row > 0),
  }
}

export function deliveryPose(time, ready) {
  const u = Math.max(0, Math.min(1, (time - ready) / 3))
  // One continuous turn from the HQ ramp through the gap between the wall
  // and the platform. Orient the whole chassis along the Bézier tangent.
  const v = 1 - u
  const cubic = (a, b, c, d) => a * v ** 3 + 3 * b * v * v * u + 3 * c * v * u * u + d * u ** 3
  const slope = (a, b, c, d) => (b - a) * v * v + 2 * (c - b) * v * u + (d - c) * u * u
  const x = [-4.89, -3.04, -1.06, 1.5]
  const z = [0.79, 3.25, 4.48, 3.45]
  return { x: cubic(...x), z: cubic(...z), yaw: -Math.atan2(slope(...z), slope(...x)) }
}

export const scouts = [
  { x: 1.19, z: -0.84 },
  { x: 1.51, z: 1.13 },
]

// A level chase rig behind the velocity vector. Steering lag belongs to
// the drive state, so playing, seeking and switching themes agree exactly.
export function rallyPose({ lane, speed, lateral, slip, chase, turn, cornering, acceleration }) {
  const v = speed / 3.6
  const pace = clamp(v / 13)
  const fast = clamp(v / 60)
  const heading = Math.asin(Math.max(-1, Math.min(1, lateral / Math.max(v, 1))))
  const yaw = heading + slip * pace
  const skid = pace * clamp((Math.abs(slip) - 0.038) * 3.55)
  const steer = Math.max(-0.5, Math.min(0.5, slip * 0.74 - turn * (0.5 - 0.43 * pace)))
  const radius = 6.42 + fast * 1.04
  const eyeX = Math.max(-5.92, Math.min(5.92, lane - Math.sin(chase) * radius))
  const eyeZ = radius * Math.cos(chase)
  const eyeY = 2.42 + 0.22 * fast
  const fov = 40 + fast * 8
  const lead = chase * 2.6 + cornering * 0.025
  return {
    yaw,
    heading,
    skid,
    steer,
    eyeX,
    eyeY,
    eyeZ,
    lead,
    fov,
    pitch: 0.003 * acceleration,
    roll: 0.0053 * cornering,
  }
}
