import * as T from 'three'
import { glow, group, mesh, randomSource, seal, tau } from './materials.js'

// The same distribution drives the two weather systems. Flakes descend on
// the pass; ash spirals up from the fissures. Points fade at both ends.
export function weather(scene) {
  const random = randomSource(872)
  const count = 1500
  const values = new Float32Array(count * 3)
  for (let i = 0; i < values.length; i++) values[i] = random()
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.BufferAttribute(values, 3))
  const mat = new T.ShaderMaterial({
    uniforms: { time: { value: 0 }, night: { value: 0 }, density: { value: 1 } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
   uniform float time,night,density;
   varying float alpha;
   void main(){
     float id=position.y*151.;
     float u=fract(position.y + time*(.048+.026*sin(id)));
     float t=mix(1.-u,u,night);
     vec3 p=vec3((position.x-.5)*27.+sin(id+time)*.48,t*14.-2.,(position.z-.5)*23.+sin(1.1*id+time*.7));
     vec4 mv=modelViewMatrix*vec4(p,1.);
     gl_Position=projectionMatrix*mv;
     gl_PointSize=clamp((28.+60.*fract(id))*density/-mv.z,1.,9.);
     alpha=smoothstep(0.,.19,u)*smoothstep(0.,.17,1.-u)*(.42+.53*fract(id*9.))*smoothstep(1.,6.,-mv.z);
   }`,
    fragmentShader: `
   varying float alpha;
   uniform float night;
   void main(){
    vec2 st=gl_PointCoord-.5;
    float d=length(st);
    float light=1.-smoothstep(.0,.5,d);
    vec3 col=mix(vec3(.9,.97,1.),vec3(1.,.34+.56*light,.09),night);
    gl_FragColor=vec4(col,light*alpha);
   }`,
  })
  const points = new T.Points(geo, mat)
  points.frustumCulled = false
  scene.add(points)
  return (t, night, density) => {
    mat.uniforms.time.value = t
    mat.uniforms.night.value = Number(night)
    mat.uniforms.density.value = density
  }
}

function stream(parent, angle) {
  const geo = new T.PlaneGeometry(1, 1, 64, 1)
  const ribbon = mesh(
    parent,
    geo,
    new T.ShaderMaterial({
      transparent: true,
      side: T.DoubleSide,
      blending: T.AdditiveBlending,
      depthWrite: false,
      uniforms: { tint: { value: new T.Color() }, strength: { value: 0 } },
      vertexShader: `varying vec2 v;
    void main(){ v=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
      fragmentShader: `varying vec2 v;
    uniform vec3 tint;
    uniform float strength;
    void main(){
      float a=1.-abs(v.y*2.-1.);
      float k=a*a*sin(v.x*3.14159265);
      gl_FragColor=vec4(mix(tint,vec3(1.),k*.45),strength*k);
    }`,
    }),
  )
  ribbon.frustumCulled = false
  const p = geo.attributes.position
  return (t, r, h, wide, color, power) => {
    ribbon.material.uniforms.tint.value.setHex(color)
    ribbon.material.uniforms.strength.value = power
    for (let i = 0; i < p.count; i++) {
      const u = (i % 65) / 64
      const a = angle + u * 4 + t * 4.7
      const b = i < 65 ? 1 : -1
      const radius = r * (0.75 + 0.25 * u) + wide * b * 0.31
      p.setXYZ(
        i,
        Math.sin(a) * radius,
        0.1 + u * h + wide * b * 0.55 + Math.sin(a * 2) * 0.1,
        Math.cos(a) * radius,
      )
    }
    p.needsUpdate = true
  }
}

// Two overlapping crescents trace the sweeps in the generated take.
function flare(parent, start, side) {
  const geometry = new T.PlaneGeometry(1, 1, 72, 1)
  const mat = new T.ShaderMaterial({
    uniforms: { opacity: { value: 0 } },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    blending: T.AdditiveBlending,
    vertexShader: `varying vec2 v; void main(){
   v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }`,
    fragmentShader: `varying vec2 v;uniform float opacity;void main(){
   float line=pow(v.y,4.);
   float strands=.15*sin(66.*v.y-8.*v.x)+.15;
   vec3 fire=mix(vec3(1.,.16,.015),vec3(1.,.99,.62),line);
   gl_FragColor=vec4(fire,opacity*sin(3.14159*v.x)*(line+v.y*.35+strands));
  }`,
  })
  const blade = mesh(parent, geometry, mat)
  blade.frustumCulled = false
  const pos = geometry.attributes.position
  return (phase) => {
    const k = (phase - start) / 0.19
    blade.visible = k > 0 && k < 1
    if (!blade.visible) return
    mat.uniforms.opacity.value = 2.6 * Math.sin(k * Math.PI)
    for (let i = 0; i < pos.count; i++) {
      const u = (i % 73) / 72,
        a = (u - 1) * 2.83 + 4.6 * k - 0.91
      const radius = 1.8 - (i < 73 ? 0 : 0.53) * Math.sin(Math.PI * u)
      pos.setXYZ(
        i,
        side * Math.sin(a) * radius,
        1.3 - 0.74 * Math.sin(a) + 0.42 * Math.cos(a),
        Math.cos(a) * radius + 0.3,
      )
    }
    pos.needsUpdate = true
  }
}

// Small rising health symbols stay upright as the camera orbits. Give them
// a darker emerald edge so they remain legible against the snow.
function healthSparks(parent) {
  const data = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < 64 * 64; i++) {
    const x = Math.abs((i % 64) - 31.5)
    const y = Math.abs(Math.floor(i / 64) - 31.5)
    const edge = Math.max(Math.min(x, y) - 7, Math.max(x, y) - 23)
    if (edge <= 0) data.set(edge < -2 ? [173, 255, 202, 255] : [9, 181, 120, 255], i * 4)
    else data.set([32, 255, 153, Math.round(104 * Math.exp(-edge * 0.34))], i * 4)
  }
  const map = new T.DataTexture(data, 64, 64)
  map.colorSpace = T.SRGBColorSpace
  map.minFilter = map.magFilter = T.LinearFilter
  map.needsUpdate = true
  const sparks = Array.from({ length: 8 }, () => {
    const spark = new T.Sprite(new T.SpriteMaterial({ map, toneMapped: false, depthWrite: false }))
    parent.add(spark)
    return spark
  })
  return (phase, strength) => {
    sparks.forEach((spark, i) => {
      const age = (phase * 1.6 + i * 0.37) % 1
      const a = (i * tau) / sparks.length + phase * 1.12
      const r = 0.77 + 0.25 * Math.sin(Math.PI * age)
      spark.position.set(r * Math.cos(a), 0.32 + 2.13 * age, r * Math.sin(a))
      spark.material.opacity = strength * Math.sin(age * Math.PI)
      spark.scale.setScalar(0.17 + 0.12 * Math.sin(age * Math.PI))
      spark.visible = strength > 0
    })
  }
}

export function spells(scene, art) {
  const root = group(scene, 0, 0.21, 0)
  const heart = art.pilgrim.getObjectByName('mixamorigSpine2')
  const sparks = healthSparks(root)
  const mark = seal(root, art.glyph, 4.1, 0xffffff, 0, 0.034, 0)
  const pulse = mesh(
    root,
    new T.RingGeometry(0.96, 1, 96),
    new T.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
    }),
  )
  pulse.rotateX(-Math.PI * 0.5)
  pulse.position.y = 0.043
  const arcs = [flare(root, 0.29, -1), flare(root, 0.55, 1)]
  const aura = mesh(
    root,
    new T.SphereGeometry(1, 48, 24),
    new T.ShaderMaterial({
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
      uniforms: { tint: { value: new T.Color() }, strength: { value: 0 } },
      vertexShader: `varying float edge;
   void main(){
    vec4 p=modelViewMatrix*vec4(position,1.);
    edge=1.-abs(dot(normalize(normalMatrix*normal),normalize(-p.xyz)));
    gl_Position=projectionMatrix*p;
   }`,
      fragmentShader: `varying float edge;uniform vec3 tint; uniform float strength;
   void main(){gl_FragColor=vec4(tint,strength*pow(max(0.,edge),2.5));}`,
    }),
  )
  const ribbons = [0, 2.09, 4.18].map((a) => stream(root, a))
  const core = glow(root, 0xffffff, 1.6, 1, 0, 1.15, 0.38)
  const shock = glow(root, 0xffffff, 5, 0.45, 0, 0.42, 0)
  const magicLight = new T.PointLight(0xffffff, 0, 5)
  magicLight.position.set(0, 1, 1)
  root.add(magicLight)
  const flecks = new T.InstancedMesh(
    new T.OctahedronGeometry(1),
    new T.MeshBasicMaterial({
      toneMapped: false,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
    196,
  )
  root.add(flecks)
  const random = randomSource(71)
  const rays = Array.from({ length: flecks.count }, () => ({
    a: random() * tau,
    pace: random(),
    w: random(),
    y: random(),
  }))
  const particle = new T.Object3D()
  flecks.frustumCulled = false
  return (kind, t, phase, night) => {
    root.visible = Boolean(kind)
    if (!kind) return
    const mend = kind === 'heal',
      strike = kind === 'strike'
    const color = mend ? 0x3bffae : strike ? 0xff5014 : night ? 0xb955ff : 0x25bfff
    const peak = strike ? (phase < 0.51 ? 0.39 : 0.65) : 0.5
    const release = T.MathUtils.clamp((phase - peak) * 3, 0, 1)
    const charge = T.MathUtils.smoothstep(phase, 0.08, peak) * (1 - T.MathUtils.smoothstep(phase, peak, 0.87))
    const flash = Math.exp(-Math.pow((phase - peak) * 28, 2))
    const warmth = mend
      ? T.MathUtils.smoothstep(phase, 0.08, 0.37) * (1 - T.MathUtils.smoothstep(phase, 0.67, 0.93))
      : 0
    const power = mend ? warmth : charge + flash
    sparks(phase, warmth)
    for (const arc of arcs) arc(strike ? phase : 0)
    aura.visible = !strike && !mend
    aura.material.uniforms.tint.value.setHex(color)
    aura.material.uniforms.strength.value = power
    aura.scale.setScalar(0.13 + 0.3 * charge + release * 2.4)
    aura.position.set(0, 1.34, 0.56 + release)
    const radius = mend ? 1.06 - 0.44 * warmth : 0.91 + 1.63 * (1 - (1 - release) ** 3)
    const angle = t * (mend ? 0.85 : 2.5)
    mark.material.color.setHex(color)
    mark.material.opacity = mend ? warmth * 0.55 : charge * 0.85
    mark.rotation.z = angle * 0.42
    mark.scale.setScalar(0.63 + 0.41 * charge)
    pulse.material.color.setHex(color)
    pulse.material.opacity = !mend && release > 0 ? (1 - release) ** 2 : 0
    pulse.scale.setScalar(radius * 1.28)
    core.material.color.setHex(color)
    if (mend) {
      // Follow the breastplate through the bow and recovery.
      root.worldToLocal(heart.localToWorld(core.position.set(0, 6, 25)))
      core.material.opacity = warmth
      core.scale.setScalar(warmth * (1.08 + 0.14 * Math.cos(phase * tau * 4)))
      magicLight.position.copy(core.position)
      magicLight.position.z += 0.55
    } else {
      core.material.opacity = charge * 0.58
      core.scale.setScalar(1.42 * power)
      core.position.set(0, 1.47, 0.6 + release)
      magicLight.position.set(0, 1, 1)
    }
    shock.material.color.setHex(color)
    shock.material.opacity = power * (night ? 0.36 : 0.19)
    magicLight.intensity = power * (night ? 6 : 3.25) * (mend ? 0.48 : 1)
    magicLight.color.setHex(color)
    for (const [i, ribbon] of ribbons.entries())
      ribbon(
        mend ? -t * 0.39 : t,
        radius + i * 0.125,
        mend ? 1.95 : strike ? 0.8 : 1.8,
        mend ? 0.115 : 0.1 + power * 0.14,
        color,
        mend ? warmth * 0.69 : power,
      )
    flecks.material.color.setHex(color).lerp(new T.Color(0xfff0b9), 0.4)
    flecks.material.opacity = mend ? warmth * 0.58 : charge
    flecks.count = mend ? rays.length / 2 : rays.length
    for (let i = 0; i < flecks.count; i++) {
      const { a, pace, w, y } = rays[i]
      const f = (phase * (mend ? 1.8 : 1.2) + pace) % 1
      const azimuth = a + angle + f
      const r = mend ? 0.65 + w * 0.5 : radius * (0.48 + 0.77 * w) + release * f
      const s = (0.012 + 0.023 * y) * Math.sin(f * Math.PI)
      particle.position.set(Math.cos(azimuth) * r, f * (0.7 + y * 2.5), Math.sin(azimuth) * r)
      particle.scale.set(s, s * (1 + y * 3.9), s)
      particle.rotation.set(Math.sin(a + angle) * release, azimuth, mend ? 0.11 : -0.7)
      particle.updateMatrix()
      flecks.setMatrixAt(i, particle.matrix)
    }
    flecks.instanceMatrix.needsUpdate = true
  }
}
