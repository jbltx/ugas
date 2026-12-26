import * as T from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'

// Use the same wheel paths for darkening the road and scattering its reflection.
export const grooveShader = `
  float grooveDistance(vec2 uv, float grain) {
    float rut = abs(mod((uv.x - .5) * 14. + 2.05, 4.1) - 2.05);
    float offset = .13 * sin(uv.y * 6.2831853) + grain * .14;
    return min(abs(rut - .94 + offset), abs(rut - 1.85 + offset * .72));
  }
`

// Mirror the car and roadside lighting across the track. Disturb the projected
// image with the moving road grain, attenuating it over slush and at the edges.
export function wetRoad(scene, texture) {
  const surface = new Reflector(new T.PlaneGeometry(14, 72, 1, 72), {
    textureWidth: 640,
    textureHeight: 384,
    multisample: 0,
    clipBias: 0.001,
    shader: {
      uniforms: {
        ...Reflector.ReflectorShader.uniforms,
        grit: { value: null },
        travel: { value: 0 },
        wet: { value: 0 },
        night: { value: 0 },
      },
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 projected;
        varying vec2 road;
        void main() {
          vec3 point = position;
          road = vec2((uv.x - .5) * 14., uv.y * 72. - 8.);
          projected = textureMatrix * vec4(point, 1.);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.);
        }
      `,
      fragmentShader: `
        ${grooveShader}
        uniform sampler2D tDiffuse;
        uniform sampler2D grit;
        uniform float travel;
        uniform float wet;
        uniform float night;
        varying vec4 projected;
        varying vec2 road;
        void main() {
          vec2 coord = vec2(road.x / 14. + .5, (road.y + 8.) / 16. + travel);
          float n = texture2D(grit,coord).r - .5;
          float pools = texture2D(grit, coord*vec2(.39,1.)).g;
          float edge = grooveDistance(coord, n);
          float groove = 1. - smoothstep(.052,.27,edge);
          float glint = 1. - smoothstep(.003,.085,abs(edge - .053));
          vec2 uv = projected.xy / projected.w + vec2(n*.015, n*.095);
          vec3 reflection = texture2D(tDiffuse,uv).rgb;
          // Break up the reflected sky along the thin ridges of packed slush.
          float fresnel = smoothstep(-3.5, 9., road.y);
          float sky = (.085 + .51*fresnel) * (1. + n);
          reflection += vec3(.96,.97,1.) * glint * sky * (.25 + .12*night);
          float alpha = wet * clamp(pools + .1 + .57*groove,0.,1.) * (1.-smoothstep(6.6,7.,abs(road.x)));
          alpha *= 1. - smoothstep(9., 52., road.y);
          gl_FragColor = vec4(reflection, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    },
  })
  surface.material.uniforms.grit.value = texture
  surface.material.transparent = true
  surface.material.depthWrite = false
  surface.rotation.x = -Math.PI / 2
  surface.position.set(0, 0.008, -28)
  scene.add(surface)
  const p = surface.geometry.attributes.position
  return (distance, point, weight, dark, scale) => {
    surface.getRenderTarget().setSize(640 * scale, 384 * scale)
    for (let i = 0; i < p.count; i++) {
      const { x, z } = point(64 - Math.floor(i / 2), i % 2 ? 7 : -7)
      p.setXY(i, x, -28 - z)
    }
    p.needsUpdate = true
    surface.material.uniforms.night.value = Number(dark)
    surface.material.uniforms.wet.value = weight
    surface.material.uniforms.travel.value = (distance / 16) % 1
  }
}
