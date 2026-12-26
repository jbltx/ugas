import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const loader = new GLTFLoader()

// Preserve the generated base colour, normals and occlusion. Isolate enamel by
// saturation so the decals, cloth and lamps survive the black chrome finish.
function enamel(material, night) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.noire = night
    shader.fragmentShader =
      'uniform float noire;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        #include <map_fragment>
        vec3 paint = diffuseColor.rgb;
        float signalRed = smoothstep(.035,.19,paint.r-max(paint.g,paint.b));
        float enamel = smoothstep(.042,.34,max(paint.r,max(paint.g,paint.b))) * (1.-signalRed);
        float chrome = enamel*noire;
        diffuseColor.rgb *= mix(vec3(1.), vec3(.038,.039,.043), chrome);
        diffuseColor.rgb *= mix(1.,.48,noire*(1.-enamel)*(1.-signalRed));
      `,
        )
        .replace(
          '#include <metalnessmap_fragment>',
          `
        #include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, .83, chrome);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        #include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .19, chrome);
      `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
        #include <emissivemap_fragment>
        totalEmissiveRadiance += signalRed * paint * (.085 + .14 * noire);
      `,
        )
  }
}

export async function asset(name, m) {
  const { scene, animations } = await loader.loadAsync('assets/scenes/models/' + name + '.glb')
  scene.animations = animations
  scene.traverse((part) => {
    if (!part.isMesh) return
    part.castShadow = part.receiveShadow = true
    if (part.isSkinnedMesh) part.frustumCulled = false
    enamel(part.material, m.noire)
  })
  return scene
}

// Ground a rigid asset after aligning its authored front to the scene.
export function orient(object, yaw, span, axis = 'x') {
  const root = new T.Group()
  root.add(object)
  object.rotation.y = yaw
  const bounds = new T.Box3().setFromObject(object, true)
  const center = bounds.getCenter(new T.Vector3())
  object.position.set(-center.x, -bounds.min.y, -center.z)
  root.scale.setScalar(span / bounds.getSize(new T.Vector3())[axis])
  return root
}
