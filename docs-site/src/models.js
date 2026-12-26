import * as T from 'three'

// Studio softboxes reflected in the enamel, metal and glass. No remote assets.
export function studio() {
  const w = 256,
    h = 128,
    pixels = new Float32Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x / w,
        v = y / h
      let light = 0.055 + 0.48 * Math.max(0, v - 0.45)
      if (v > 0.84) light += 1.25
      if (v > 0.53 && v < 0.8) {
        if ((u > 0.1 && u < 0.14) || (u > 0.56 && u < 0.595) || (u > 0.89 && u < 0.9)) light += 5.5
        if ((u > 0.28 && u < 0.36) || (u > 0.72 && u < 0.82)) light += 1.8
      }
      if (v > 0.48 && v < 0.497) light += 1.6
      pixels.set([light, light * 1.01, light * 1.06, 1], (y * w + x) * 4)
    }
  const env = new T.DataTexture(pixels, w, h, T.RGBAFormat, T.FloatType)
  env.mapping = T.EquirectangularReflectionMapping
  env.needsUpdate = true
  return env
}
