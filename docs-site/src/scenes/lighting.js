import * as T from 'three'
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js'

// Wrap a mirrored strip of the panorama around the studio. The broad sky and
// narrow softboxes are in linear HDR, for distinct glints on chrome and paint.
export function environment(image, night) {
  const sky = document.createElement('canvas')
  sky.width = 512
  sky.height = 256
  const ctx = sky.getContext('2d')
  ctx.drawImage(image, 0, 0, 256, 256)
  ctx.translate(512, 0)
  ctx.scale(-1, 1)
  ctx.drawImage(image, 0, 0, 256, 256)
  const { data } = ctx.getImageData(0, 0, 512, 256)
  const hdr = new Float32Array(data.length)
  for (let y = 0; y < 256; y++) {
    const height = (128 - y) / 128
    for (let x = 0; x < 512; x++) {
      const pixel = 4 * (y * 512 + x)
      const h = height + 0.14 * Math.sin((x * Math.PI) / 128)
      let light = height > 0.69 ? 1.8 : 0.018
      if (h > 0.16 && h < 0.56) {
        if ((x > 16 && x < 68) || (x > 320 && x < 354)) light += 3.1
        if ((x > 192 && x < 206) || (x > 402 && x < 435)) light += 6.8
      }
      if (h > 0.04 && h < 0.064 && x % 110 < 92) light += 5
      if (h < -0.31 && h > -0.34 && x % 160 > 65) light += 1.1
      for (let c = 0; c < 3; c++) {
        const reflected = (data[pixel + c] / 255) ** 2.2
        hdr[pixel + c] = light * (1 + c * 0.019) + reflected * (night ? 1.4 : 0.29)
      }
      hdr[pixel + 3] = 1
    }
  }
  const texture = new T.DataTexture(hdr, 512, 256, T.RGBAFormat, T.FloatType)
  texture.flipY = true
  texture.mapping = T.EquirectangularReflectionMapping
  texture.needsUpdate = true
  return texture
}

// Operate on the resolved display colors so the illustrated backdrop and the
// tone-mapped foreground share the same fine grain and highlight diffusion.
export function finishingPass(renderer) {
  const size = new T.Vector2()
  const frame = { value: null }
  const quad = new FullScreenQuad(
    new T.ShaderMaterial({
      uniforms: { frame, size: { value: size } },
      depthTest: false,
      depthWrite: false,
      vertexShader: `
      void main() { gl_Position = vec4(position.xy, 0., 1.); }
    `,
      fragmentShader: `
      uniform sampler2D frame;
      uniform vec2 size;
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        vec3 color = texture2D(frame, uv).rgb;
        vec2 r = vec2(1.3, .65) / size;
        vec3 blur = .25 * (texture2D(frame, uv+r).rgb + texture2D(frame, uv-r).rgb
                          +texture2D(frame, uv+vec2(-r.x,r.y)).rgb + texture2D(frame, uv+vec2(r.x,-r.y)).rgb);
        vec3 glow = max(blur - .73, 0.) * .16;
        float noise = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
        float vignette = dot(uv - .5, uv - .5);
        vec3 film = color + .15 * (color - blur) + glow + (noise - .5) * .024;
        gl_FragColor = vec4(film * (1. - .155 * vignette), 1.);
      }
    `,
    }),
  )
  return () => {
    renderer.getDrawingBufferSize(size)
    const image = frame.value?.image
    if (image?.width !== size.x || image.height !== size.y) {
      frame.value?.dispose()
      frame.value = new T.FramebufferTexture(size.x, size.y)
      frame.value.minFilter = frame.value.magFilter = T.LinearFilter
    }
    renderer.copyFramebufferToTexture(frame.value)
    quad.render(renderer)
  }
}
