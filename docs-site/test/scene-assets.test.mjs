import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

function model(name) {
  const data = readFileSync(new URL('../static/scenes/models/' + name + '.glb', import.meta.url))
  assert.equal(data.toString('ascii', 0, 4), 'glTF')
  assert.equal(data.readUInt32LE(8), data.length)
  return JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)))
}

test('all scene models are self-contained and have colour and normal maps', () => {
  for (const name of [
    'athlete',
    'eyebot',
    'coupe',
    'hq',
    'extractor',
    'depot',
    'pad',
    'walker',
    'scout',
    'crawler',
    'hauler',
  ]) {
    const glb = model(name)
    assert.ok(glb.buffers.every((b) => !b.uri))
    assert.ok(glb.images.every((img) => Number.isInteger(img.bufferView)))
    for (const material of glb.materials) {
      assert.ok(material.pbrMetallicRoughness.baseColorTexture, name)
      assert.ok(material.normalTexture, name)
    }
  }
})

test('animated model parts have stable names and pivots', () => {
  const rig = model('athlete')
  const joints = rig.skins[0].joints.map((i) => rig.nodes[i].name)
  for (const name of ['Hips', 'Spine02', 'neck', 'Head']) assert.ok(joints.includes(name), name)
  for (const side of ['Left', 'Right'])
    for (const bone of ['Arm', 'ForeArm', 'Hand', 'UpLeg', 'Leg', 'Foot'])
      assert.ok(joints.includes(side + bone), side + bone)
  const coupe = model('coupe')
  for (const name of ['FrontL', 'FrontR', 'RearL', 'RearR']) {
    const wheel = coupe.nodes.find((node) => node.name === name)
    const [x, y, z] = wheel.translation
    assert.ok(y > 0 && Math.sign(x) === (name.endsWith('L') ? -1 : 1))
    assert.equal(Math.sign(z), name.startsWith('Front') ? -1 : 1)
    const pos = coupe.meshes[wheel.mesh].primitives[0].attributes.POSITION
    assert.ok(Math.abs(coupe.accessors[pos].min[1] + y) < 0.002)
  }
  const walker = model('walker')
  for (let i = 0; i < 4; i++) assert.ok(walker.nodes.some((n) => n.name === 'Leg' + i && n.translation))
})

test('Phase Dash ships a sampled animation for the full android rig', () => {
  const rig = model('athlete')
  const [take] = rig.animations
  const rotations = take.channels.filter((c) => c.target.path === 'rotation')
  assert.deepEqual(new Set(rotations.map((c) => c.target.node)), new Set(rig.skins[0].joints))
  for (const channel of rotations) {
    const sampler = take.samplers[channel.sampler]
    const timestamps = rig.accessors[sampler.input]
    // The marker bones on the head and toe tips have constant rotations.
    const marker = ['head_end', 'headfront', 'LeftToe_end', 'RightToe_end'].includes(
      rig.nodes[channel.target.node].name,
    )
    if (!marker) assert.equal(timestamps.count, 240)
    assert.ok(timestamps.max[0] > 3.97)
    assert.equal(rig.accessors[sampler.output].count, timestamps.count)
  }
})
