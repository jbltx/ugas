import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Box3, Scene, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { actors, company, relics } from '../src/sanctum/cast.js'

// Keep mesh, skin, inverse binds, joint tracks and transforms intact. The
// node tests do not have a browser image decoder for the embedded textures.
async function load(name) {
  const data = readFileSync(new URL('../art/sanctum/' + name + '.glb', import.meta.url))
  const end = 20 + data.readUInt32LE(12)
  const json = JSON.parse(data.toString('utf8', 20, end))
  assert.equal(data.readUInt32LE(8), data.length)
  assert.ok(json.buffers.every((b) => !b.uri))
  for (const mat of json.materials ?? []) {
    assert.ok(mat.pbrMetallicRoughness.baseColorTexture, name)
    assert.ok(json.images.every((img) => Number.isInteger(img.bufferView)))
  }
  if (json.materials) {
    json.materials = json.materials.map(() => ({}))
    data.fill(32, 20, end)
    data.write(JSON.stringify(json), 20)
  }
  return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '')
}

async function loadCast() {
  const art = {}
  for (const key of ['pilgrim', 'guardian-rig', 'sentinel-rig', 'oracle-rig', ...relics]) {
    art[key] = (await load(key)).scene
  }
  for (const key of ['idle', 'cast', 'strike', 'heal', 'run', 'fall']) {
    art[key] = (await load('anim-' + key)).animations[0]
    assert.ok(art[key].duration > 3.9)
  }
  return art
}

test('Restoration holds both hands close to the chest and opens the arms during recovery', async () => {
  const art = await loadCast()
  const scene = new Scene()
  const draw = company(scene, art)
  function gesture(spell, time) {
    draw('magic', spell, 'idle', time)
    const joint = (name) => art.pilgrim.getObjectByName('mixamorig' + name).getWorldPosition(new Vector3())
    const chest = joint('Spine2')
    const left = joint('LeftHand')
    const right = joint('RightHand')
    return {
      reach: Math.max(left.distanceTo(chest), right.distanceTo(chest)),
      span: left.distanceTo(right),
      height: chest.y,
    }
  }
  const push = gesture('cast', 2.15)
  const bow = gesture('heal', 1.25)
  const recovered = gesture('heal', 2.8)
  assert.ok(bow.reach < 0.4 && bow.span < 0.25)
  assert.ok(recovered.span > 1.4 && recovered.height > bow.height + 0.1)
  assert.ok(push.reach > 0.7 && push.span < 0.6)
  assert.deepEqual(gesture('cast', 2.15), push)
})

test('the four Journey rigs remain grounded across pose changes and a fall', async () => {
  const art = await loadCast()
  const scene = new Scene()
  const draw = company(scene, art)
  for (const [index, actor] of actors.entries()) {
    const mode = index ? 'enemies' : 'hero'
    for (const [pose, t] of [
      ['idle', 1.2],
      ['fall', 2.8],
      ['idle', 1.2],
    ]) {
      draw(mode, actor, pose, t)
      scene.updateMatrixWorld(true)
      const body = scene.children[index].getObjectByProperty('isSkinnedMesh', true)
      const bounds = new Box3().setFromObject(body, true)
      const offset = bounds.min.y - 0.2
      assert.ok(offset > -0.08 && offset < 0.28, actor + ' ' + pose + ' floor offset ' + offset)
      assert.equal(bounds.max.y > 1.56, pose === 'idle')
    }
  }
  draw('world', 'empty', 'idle', 0)
  assert.ok(scene.children.every((o) => !o.visible))
  draw('world', 'awake', 'idle', 0)
  assert.equal(scene.children.filter((o) => o.visible).length, 6)
})

test('the environmental assets have embedded geometry and textures', async () => {
  for (const key of ['fir', 'bluff', 'gate', 'quartz']) {
    const { scene } = await load(key)
    assert.ok(scene.getObjectByProperty('isMesh', true).geometry.attributes.position.count > 1000)
  }
})
