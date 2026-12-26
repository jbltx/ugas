import { rallyPose } from './motion.js'

// The road is drawn in the car's present tangent frame. Move earlier contact
// patches into that same frame, including the rotation through a bend.
export function tirePath(state, point) {
  const path = []
  function sample(car) {
    const at = point(car.distance - state.distance, car.lane)
    const { yaw, skid } = rallyPose(car)
    const angle = at.angle + yaw
    path.push({
      x: at.x,
      z: at.z,
      sin: Math.sin(angle),
      cos: Math.cos(angle),
      time: car.time,
      distance: car.distance,
      speed: car.speed,
      mud: car.mud,
      load: car.cornering,
      slip: car.slip,
      brake: car.braking ? Math.min(1, car.speed / 26) : 0,
      skid,
    })
  }
  sample(state)
  for (let i = state.trail.length - 1; i >= 0; i--) {
    const frame = state.trail[i]
    if (frame.distance < path.at(-1).distance - 0.0001) sample(frame)
  }
  return path
}

export function contactPatch(frame, wheel) {
  const side = Math.sign(wheel.x)
  const rear = wheel.z > 0
  const weight = Math.max(0.6, Math.min(1.4, 1 - side * frame.load * 0.046))
  const slide = frame.skid * (rear ? 1 : 0.54)
  const pressure = Math.min(1, (slide + frame.brake * (rear ? 0.6 : 0.87)) * weight)
  return {
    x: frame.x + wheel.x * frame.cos - wheel.z * frame.sin,
    z: frame.z + wheel.z * frame.cos + wheel.x * frame.sin,
    pressure,
    spray:
      weight *
      (rear ? 1 : 0.36) *
      Math.min(1.45, frame.speed / 85) *
      ((frame.mud ? 0.72 : 0.21) + slide * 0.78 + frame.brake * 0.27),
  }
}
