// Screen space only. Collision, inputs, tire history and replay clocks always
// use the same simulation, even when a large display exceeds the pixel budget.
const levels = [
  { pixels: 2600000, scale: 1, shadow: 1024, reflection: 1, finish: true },
  { pixels: 1600000, scale: 0.82, shadow: 768, reflection: 0.75, finish: true },
  { pixels: 950000, scale: 0.65, shadow: 512, reflection: 0.5, finish: false },
]

export function renderRatio(width, height, deviceRatio, quality) {
  return Math.min(Math.min(deviceRatio, 2) * quality.scale, Math.sqrt(quality.pixels / (width * height)))
}

// Only measure consecutive animation frames. Short stalls (e.g. shader
// compilation) get one vote, and recovery requires sustained headroom.
export function adaptiveQuality() {
  let level = 0,
    frames = 0,
    elapsed = 0,
    fastWindows = 0
  return (seconds) => {
    if (!seconds || seconds > 0.2) {
      frames = elapsed = fastWindows = 0
    } else {
      elapsed += Math.min(seconds, 0.08)
      if (++frames === 24) {
        const mean = elapsed / frames
        fastWindows = mean < 0.021 ? fastWindows + 1 : 0
        if (mean > 0.032) level = Math.min(level + 1, levels.length - 1)
        if (fastWindows >= 5) {
          level = Math.max(0, level - 1)
          fastWindows = 0
        }
        frames = elapsed = 0
      }
    }
    return levels[level]
  }
}
