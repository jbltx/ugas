import * as T from 'three'
import { trailLength, trailSpacing } from '../drive.js'
import { contactPatch, tirePath } from './tire-path.js'

// Reconstruct a short ribbon for each wheel. Its UVs are measured in metres,
// so the tread and the torn edges stay on the road as the car moves.
function skidRibbon(scene, uniforms) {
  const segments = Math.ceil(trailLength / trailSpacing) + 1
  const geometry = new T.PlaneGeometry(1, 1, 1, segments)
  const position = geometry.getAttribute('position').setUsage(T.DynamicDrawUsage)
  const tread = new T.BufferAttribute(new Float32Array(position.count * 4), 4).setUsage(T.DynamicDrawUsage)
  geometry.setAttribute('tread', tread)
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `
      attribute vec4 tread;
      varying vec4 surface;
      void main(){
        surface = tread;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D grit;
      uniform float night;
      varying vec4 surface;
      void main(){
        float x = surface.x, s = surface.y, pressure = surface.z, slush = surface.w;
        float grain = texture2D(grit, vec2(x*.045, s*.086)).r;
        float scuff = texture2D(grit, vec2(x*.11, s*.016)).g;
        float edge = abs(x) + (grain-.5)*.16 + (scuff-.5)*.08;
        float band = 1.-smoothstep(.57,.73,edge);
        // Grooves, feathering and a faint, repeating angled tread in compressed slush.
        float ribs = smoothstep(.76,.99,cos(x*21.));
        float blocks = smoothstep(.59,.93,cos(s*49. + 4.3*abs(x)));
        float ink = (.88 + .12*scuff - .17*ribs - .22*blocks*slush*(1.-pressure));
        float mark = band * ink * mix(sqrt(pressure), .65+.35*pressure, slush);
        float shoulder = (1.-smoothstep(.01,.18,abs(edge-.78))) * grain;
        float rim = shoulder * mix(.66*pressure,.79,slush);
        vec3 rubber = mix(vec3(.007,.008,.011),vec3(.0007,.001,.0013),night);
        vec3 ridge = mix(vec3(.78,.83,.9),vec3(.29,.32,.36),night);
        vec3 color = mix(rubber,ridge,rim/max(.001,rim+mark));
        gl_FragColor = vec4(color, clamp(mark+rim,0.,.98));
        #include <colorspace_fragment>
      }
    `,
  })
  material.forceSinglePass = true
  const strip = new T.Mesh(geometry, material)
  strip.renderOrder = 1
  strip.frustumCulled = false
  scene.add(strip)
  return (path, contacts) => {
    geometry.setDrawRange(0, (path.length - 1) * 6)
    for (let i = 0; i < path.length; i++) {
      const frame = path[i],
        p = contacts[i]
      const half = 0.232 + p.pressure * 0.102
      for (let j = 0; j < 2; j++) {
        const sign = 2 * j - 1
        const k = 2 * i + j
        position.setXYZ(k, p.x + sign * half * frame.cos, 0.014, p.z + sign * half * frame.sin)
        tread.setXYZW(k, sign, frame.distance, p.pressure, Number(frame.mud))
      }
    }
    position.needsUpdate = tread.needsUpdate = true
  }
}

// One birth sample feeds a group of independent droplets, flakes and puffs.
// Each sample has a fixed simulation timestamp. Rendering more frames never
// produces more spray, and seeking to any timestamp rebuilds the same plume.
const rate = 120
const slices = 60
const batch = 50

function spray(scene, uniforms) {
  const geometry = new T.InstancedBufferGeometry()
  const quad = new T.PlaneGeometry(2, 2)
  geometry.setIndex(quad.index)
  geometry.setAttribute('position', quad.getAttribute('position'))
  function data(name) {
    const attr = new T.InstancedBufferAttribute(new Float32Array(4 * 4 * slices), 4, false, batch)
    geometry.setAttribute(name, attr.setUsage(T.DynamicDrawUsage))
    return attr
  }
  const start = data('start')
  const launch = data('launch')
  const material = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 start;
      attribute vec4 launch;
      uniform float night;
      uniform float brake;
      uniform vec3 travel;
      varying vec2 local;
      varying vec4 tint;
      varying vec4 detail;
      // Integer noise gives each birth a stable, independent direction.
      float random(inout uint n) {
        n = 1664525u * n + 1013904223u;
        uint r = (n ^ (n >> 16u)) * 2246822519u;
        return float(r ^ (r >> 13u)) * (1. / 4294967296.);
      }
      void main(){
        int slot = gl_InstanceID % ${batch};
        uint seed = uint(launch.w + 65536.) * 1013u + uint(slot);
        bool jet = slot < 2;
        bool mist = slot < 4;
        float stagger = (jet ? (float(slot)+.5)/2. : random(seed)) / ${rate}.;
        float age = start.z + stagger;
        float power = start.w;
        float ice = launch.z;
        float side = sign(launch.x);
        float exposed = abs(launch.x);
        float lift = random(seed);
        float wind = random(seed) - .5;
        float size = random(seed);
        float jitter = random(seed);
        float life = mist ? .32+.16*lift : .18+.23*jitter;
        float u = age / life;
        float fan = side * (1.35 + 3.9*lift) + wind * 7.6 - launch.y*10.6;
        float kick = .72 + 7.8 * lift * lift;
        float rise = kick * (.61 + .43*power) * mix(.78,1.,ice);
        float speedRatio = min(length(travel)/22.,1.4);
        float burst = .91 + .09*sin(launch.w*.043 + side);
        float back = 1.5 + 5.4*jitter;
        vec3 origin = vec3(start.x + wind*.31,.055,start.y + .13) - travel*stagger;
        vec3 speed = vec3(fan, rise, back);
        // A dense, low crest at the edge of the tire breaks into mist.
        if(jet) {
          origin.x += side*.114 - wind*.13;
          speed = vec3(side*(3.+5.8*lift) - launch.y*8., 2.7+5.7*size, -5.+5.*wind);
        } else if(mist) {
          // Larger clouds drift in the wake, pulled forward by the car.
          speed *= vec3(1.36,1.07,1.);
          speed.z = -4.5 + 4.6*jitter;
        } else if (slot < 23) {
          // Small drops rolling off the crest catch the sky above the wheel.
          speed = vec3(side*(3.6+6.*lift) + wind*11. - launch.y*9.,
                       3.6+7.4*jitter*jitter, -6.+4.*wind);
          origin.x += side*.13;
        }
        speed *= (.47 + .53*speedRatio) * burst;
        vec3 center = origin + speed * age;
        float gravity = jet ? 16. : (mist ? 3.2 : 12.5);
        center.y -= gravity*age*age;
        speed.y -= 2.*gravity*age;
        vec4 view = modelViewMatrix * vec4(center,1.);
        float opacity = smoothstep(.0,.009,age) * (1.-smoothstep(.42,1.,u));
        opacity *= smoothstep(.005,.058,center.y) * smoothstep(1.4,3.1,-view.z);
        if (opacity <= 0. || power < .03) {
          gl_Position = vec4(2.,2.,2.,1.);
          return;
        }
        local = position.xy;
        float warmth = (1.-smoothstep(.005,.087,age)) * exposed * (.028 + .09*night + .54*brake);
        vec3 amber = vec3(1.,.16,.026) * warmth;
        float angle = jitter * 6.283 + age*(wind*9.);
        detail = vec4(mist ? (jet ? 2. : 1.) : (slot < 11 && ice > .5 ? -1. : 0.),size,angle,age);
        // Project velocity relative to the chase camera, including perspective.
        vec3 velocity = mat3(modelViewMatrix) * (speed - travel);
        vec2 dir = velocity.xy - view.xy * velocity.z / view.z;
        float extent = length(dir);
        vec2 axis = dir / max(.0001,extent);
        if(mist) {
          float radius = (.13 + age * (1.88 + size*2.41)) * (.75 + power*.27);
          if(jet) {
            view.xy += (axis*local.x*1.04 + vec2(-axis.y,axis.x)*local.y*.86)*radius;
          } else {
            view.xy += local * vec2(1.31,.87)*radius;
          }
          vec3 vapor = mix(vec3(.81,.85,.92),vec3(.12,.14,.17),night);
          float density = jet ? .235*(1.-smoothstep(.026,.135,age)) : .135;
          if(jet) vapor *= mix(1.19,1.48,night);
          tint = vec4(vapor + amber*.79, opacity * min(1.5,power) * density);
        } else {
          float radius = (.0048 + .014*size*size*size) * (.88+.22*power);
          if (detail.x < -.5) radius = .008 + .021*size*size;
          float streak = min(.072,extent*.0028) * (1.-size*.87);
          if (detail.x < -.5) streak *= .27;
          view.xy += axis * (radius+streak)*local.y + vec2(axis.y,-axis.x)*radius*local.x;
          float glint = random(seed);
          vec3 crystal = mix(vec3(.042,.051,.062),vec3(1.),glint*glint);
          crystal *= mix(1.,.28+.43*glint,night);
          tint = vec4(crystal+amber,opacity * min(1.,power) * (.72+.28*glint));
        }
        gl_Position = projectionMatrix * view;
      }
    `,
    fragmentShader: `
      uniform sampler2D grit;
      varying vec2 local;
      varying vec4 tint;
      varying vec4 detail;
      void main() {
        float r2 = dot(local,local);
        if(r2>1.) discard;
        vec4 color = tint;
        if (detail.x > .5) {
          // Turbulence at three scales breaks up the edges as a puff expands.
          float c = cos(detail.z), s = sin(detail.z);
          vec2 q = mat2(c,s,-s,c) * local;
          if(detail.x>1.5) q = local * vec2(.92,1.52);
          q = q * .025 + detail.y + vec2(.013,-.026)*detail.w;
          float swirl = texture2D(grit,q).r*.53 + texture2D(grit,q*2.93).g*.3 +
                        texture2D(grit,q*7.19).b*.17;
          float density = 1.-smoothstep(.12,.89,r2 + (.5-swirl)*2.07);
          color.rgb *= .29 + 1.05*swirl + .24*local.y;
          if(detail.x>1.5) {
            // Broken, backlit edges at the transition from foam to droplets.
            float sparkle = smoothstep(.57,.87,texture2D(grit,q*4.6).r);
            density *= .47 + 1.5*sparkle;
            color.rgb += vec3(1.1,1.17,1.26) * sparkle * sparkle;
          }
          color.a *= density * (.25 + .92*swirl) * (1.-smoothstep(.65,1.,r2));
        } else if (detail.x < -.5) {
          // Tumbling chips have a broken silhouette and contrasting facets.
          float theta = detail.z + 13.*detail.w;
          vec2 q = mat2(cos(theta),sin(theta),-sin(theta),cos(theta))*local;
          float d = max(max(abs(q.x+.24*q.y)*1.14,abs(q.y)),abs(q.x-q.y)*.86);
          color.a *= 1.-smoothstep(.62,.91,d);
          color.rgb *= .47 + .52 * step(q.y,q.x);
          color.rgb += vec3(.75,.8,.91) * smoothstep(-.23,.35,local.y - .3*local.x);
        } else {
          color.a *= 1.-smoothstep(.05,1.,r2);
          color.rgb += vec3(.52) * (1.-r2) * detail.y;
        }
        gl_FragColor = color;
        #include <colorspace_fragment>
      }
    `,
  })
  const cloud = new T.Mesh(geometry, material)
  cloud.frustumCulled = false
  cloud.renderOrder = 3
  scene.add(cloud)

  return (path, patches, wheels) => {
    const time = path[0].time
    const tick = Math.floor(time * rate + 1e-7)
    let index = 1,
      count = 0
    for (let k = 0; k < slices; k++) {
      const born = (tick - k) / rate
      while (index < path.length && path[index].time > born) index++
      if (index === path.length) break
      const a = path[index - 1],
        b = path[index]
      const t = (a.time - born) / (a.time - b.time)
      for (let j = 0; j < wheels.length; j++) {
        const p = patches[j][index - 1],
          q = patches[j][index]
        const rear = wheels[j].z > 0
        const power = p.spray + t * (q.spray - p.spray)
        if (power < 0.03) continue
        start.setXYZW(count, p.x + t * (q.x - p.x), p.z + t * (q.z - p.z), time - born, power)
        launch.setXYZW(
          count,
          Math.sign(wheels[j].x) * (rear ? 1 : 0.25),
          a.slip + t * (b.slip - a.slip),
          Number(a.mud),
          ((tick - k) * 4 + j) % 65536,
        )
        count++
      }
    }
    geometry.instanceCount = count * batch
    start.needsUpdate = launch.needsUpdate = true
  }
}

export function tireEffects(scene, wheels, grit, noire) {
  const uniforms = {
    grit: { value: grit },
    night: noire,
    brake: { value: 0 },
    travel: { value: new T.Vector3() },
  }
  const marks = wheels.map(() => skidRibbon(scene, uniforms))
  const emit = spray(scene, uniforms)
  return (state, point) => {
    const path = tirePath(state, point)
    const patches = wheels.map((wheel) => path.map((frame) => contactPatch(frame, wheel)))
    uniforms.travel.value.set(state.lateral, 0, -state.speed / 3.6)
    uniforms.brake.value = Number(state.braking)
    marks.forEach((draw, i) => draw(path, patches[i]))
    emit(path, patches, wheels)
  }
}
