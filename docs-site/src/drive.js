import { tires } from './scenarios.js'

const limit = (x, amount) => Math.max(-amount, Math.min(amount, x))
const damp = (from, to, rate, dt) => from + (to - from) * -Math.expm1(-rate * dt)

// Both the road mesh and the driver assist follow this continuous centreline.
// Distance is measured along the road in metres, heading in radians.
const curvature = 0.0046
const frequency = 0.015
export const roadHeading = (s) => -(curvature / frequency) * Math.sin(s * frequency)
export const roadCurvature = (s) => -curvature * Math.cos(s * frequency)

// Visible road behind the car, in metres. The minimum sample spacing bounds
// the number of points even if the player crawls or stops during a slide.
export const trailLength = 8
export const trailSpacing = 0.08

export function startDrive() {
  const initial = {
    time: 0,
    speed: 86,
    mud: true,
    distance: 0,
    lane: 0,
    turn: 0,
    lateral: 0,
    slip: 0,
    yawRate: 0,
    chase: 0,
    acceleration: 0,
    cornering: 0,
    drift: 0,
    cruise: true,
    braking: false,
    slide: false,
  }
  // Playback opens at cruising speed. Seed the visible stretch behind the car.
  const samples = Math.ceil(trailLength / 0.2)
  const trail = Array.from({ length: samples + 1 }, (_, i) => {
    const distance = ((i - samples) * trailLength) / samples
    return { ...initial, distance, time: distance / (initial.speed / 3.6) }
  })
  return { ...initial, trail }
}

// Keep the assisted line through the bends. Keyboard input asks for a change
// of direction relative to that line. Integrate the velocity separately from
// the chassis heading so releasing the wheel does not instantly cancel a slide.
export function driveStep(car, dt, keys, { grip, maxSpeed, mud }) {
  const steer = Number(keys.has('d')) - Number(keys.has('a'))
  const throttle = keys.has('w')
  const trail = car.trail.slice()
  const c = { ...car, mud, trail, slide: keys.has('shift'), braking: keys.has('s') }
  if (throttle || c.braking) c.cruise = false
  const steps = Math.ceil(dt * 120)
  const h = dt / Math.max(1, steps)
  for (let i = 0; i < steps; i++) {
    c.time += h
    const v = c.speed / 3.6
    const pace = Math.min(1, v / 13)
    const adhesion = grip * 9.81
    const curve = roadCurvature(c.distance)
    const bend = v * v * curve
    c.turn = damp(c.turn, steer, steer ? 6.8 : 9.4, h)
    c.drift = damp(c.drift, c.slide ? pace : 0, c.slide ? 7.5 : 4.7, h)

    // Longitudinal load uses some of the tires' available grip. Shift lets
    // the rear slide, and speed bleeds off under braking or sideways scrub.
    const drag = 0.24 + 0.00058 * v * v
    const engine = 6.4 / Math.max(1, v / 23)
    const drive = c.braking
      ? -adhesion * 0.91
      : throttle
        ? Math.min(adhesion * 0.79, engine)
        : c.cruise
          ? drag + limit((86 - c.speed) * 0.22, 1.8)
          : 0
    const verge = Math.max(0, Math.abs(c.lane) - 4)
    const scrub = Math.max(0, -Math.sign(c.lane) * bend - adhesion)
    const loss = v * (0.033 * c.drift + 0.38 * c.slip ** 2) + verge * (scrub + 1.7 * Math.abs(c.turn))
    const accel = drive - drag - loss
    const speed = Math.max(0, Math.min(maxSpeed / 3.6, v + accel * h))
    c.acceleration = damp(c.acceleration, speed > 0 ? accel : 0, 7, h)
    c.speed = speed * 3.6

    // A friction circle bounds cornering under power and braking. Taper the
    // requested lateral speed near the verge so a held key follows the rail.
    const available = Math.sqrt(Math.max(0, adhesion ** 2 - limit(drive, adhesion) ** 2))
    const room = Math.max(0, 5 - Math.sign(c.turn) * c.lane)
    const desired = c.turn * Math.min(5.45, speed * 0.25, 1.6 * room, Math.sqrt(1.24 * available * room))
    const response = (2.15 + 2.65 * grip) * (1 - 0.31 * c.drift)
    const lateralForce = limit((desired - c.lateral) * response + bend, available)
    const free = limit(c.lateral + (lateralForce - bend) * h, speed * 0.32)
    const lateral = limit(free, 2.4 * (5 - Math.sign(free) * c.lane))
    c.lane = limit(c.lane + 0.5 * (lateral + c.lateral) * h, 5)
    c.lateral = lateral
    c.cornering = damp(c.cornering, lateralForce, 7, h)

    // Rear slip builds progressively with load. The yaw spring dissipates
    // it when grip returns instead of snapping the body back onto the path.
    const load = lateralForce / adhesion
    const slip =
      pace *
      (0.038 * load + (Math.min(1, room) * c.drift * (0.27 * c.turn + 0.125 * load)) / Math.sqrt(grip + 0.3))
    const rate = 6.4 + 4.1 * grip
    c.yawRate += ((slip - c.slip) * rate ** 2 - 1.75 * rate * c.yawRate) * h
    c.slip += c.yawRate * h
    const forward = Math.sqrt(Math.max(0, speed ** 2 - c.lateral ** 2))
    c.distance += (forward * h) / (1 - curve * c.lane)
    const heading = Math.atan2(c.lateral, Math.max(forward, 1))
    c.chase = damp(c.chase, heading + 0.13 * c.slip, 3.65, h)

    // Store the contact with the inputs that produced it. Never retain links
    // to earlier trails or change a mark when a new control is pressed.
    if (c.distance - trail.at(-1).distance >= trailSpacing) {
      const { trail: _, ...frame } = c
      trail.push(frame)
    }
  }
  while (trail.length > 1 && c.distance - trail[0].distance > trailLength) trail.shift()
  return c
}

// Record at fixed intervals so seeking in either direction is reproducible.
export function driveReplay() {
  const traction = tires()
  const frames = []
  let car = startDrive()
  const commands = [
    [0, 'w'],
    [0.38, 'a shift'],
    [1.14, ''],
    [1.4, 'd'],
    [1.61, ''],
    [1.92, 'w'],
    [2.87, 'd'],
    [3.22, ''],
    [3.54, 'a'],
    [3.89, ''],
    [4.13, 's'],
    [4.41, 'w'],
    [4.79, 'd shift'],
    [5.39, 'a'],
    [6.07, ''],
    [6.21, 'w'],
    [6.74, 'a'],
    [7.02, ''],
    [7.18, 'd'],
    [7.48, 'w'],
  ].map(([at, keys]) => [at, new Set(keys ? keys.split(' ') : [])])
  for (let i = 0; i <= 960; i++) {
    const t = i / 120
    const mud = t < 4
    const [, keys] = commands.findLast(([at]) => at <= t)
    const modifiers = traction(mud)
    car = driveStep(car, i ? 1 / 120 : 0, keys, { ...modifiers, mud })
    frames.push({ ...car, ...modifiers, mud, keys })
  }
  return (t) => frames[Math.round(t * 120)]
}

// One-metre samples in the tangent frame at the car. Integrating the same
// heading in both directions keeps a fixed bend in place as we drive over it.
export function roadFrame(distance) {
  const axis = roadHeading(distance)
  const samples = Array(97)
  samples[8] = { x: 0, z: 0, angle: 0 }
  for (const step of [-1, 1]) {
    for (let s = step; s >= -8 && s <= 88; s += step) {
      const prev = samples[s + 8 - step]
      const mid = roadHeading(distance + s - step / 2) - axis
      samples[s + 8] = {
        x: prev.x + step * Math.sin(mid),
        z: prev.z - step * Math.cos(mid),
        angle: roadHeading(distance + s) - axis,
      }
    }
  }
  return (s, side) => {
    const i = Math.floor(s)
    const a = samples[i + 8],
      b = samples[Math.min(96, i + 9)]
    const angle = a.angle + (b.angle - a.angle) * (s - i)
    return {
      x: a.x + (b.x - a.x) * (s - i) + side * Math.cos(angle),
      z: a.z + (b.z - a.z) * (s - i) + side * Math.sin(angle),
      angle,
    }
  }
}
