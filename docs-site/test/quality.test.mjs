import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adaptiveQuality, renderRatio } from '../src/scenes/quality.js'

function frames(sample, count, seconds) {
  let quality
  for (let i = 0; i < count; i++) quality = sample(seconds)
  return quality
}

test('a stalled frame, pausing and isolated scrubs do not downgrade a scene', () => {
  const sample = adaptiveQuality()
  const full = sample(0)
  sample(0.1)
  assert.equal(frames(sample, 23, 1 / 60), full)
  for (let i = 0; i < 4; i++) {
    assert.equal(frames(sample, 17, 1 / 20), full)
    sample(i % 2 ? 0 : 2)
  }
})

test('sustained slow playback reduces GPU work and recovery needs consistent fast frames', () => {
  const sample = adaptiveQuality()
  const full = sample(0)
  const medium = frames(sample, 24, 1 / 24)
  const low = frames(sample, 24, 1 / 24)
  for (const key of ['pixels', 'scale', 'shadow', 'reflection']) {
    assert.ok(low[key] < medium[key] && medium[key] < full[key])
  }
  assert.equal(low.finish, false)
  assert.equal(frames(sample, 240, 1 / 15), low)
  assert.equal(frames(sample, 119, 1 / 60), low)
  assert.equal(sample(1 / 60), medium)
  assert.equal(frames(sample, 120, 1 / 60), full)
  assert.equal(full.finish, true)
  assert.equal(adaptiveQuality()(0), full)
})

test('small canvases keep high density while fullscreen buffers stay within the pixel budget', () => {
  const sample = adaptiveQuality()
  const full = sample(0)
  assert.equal(renderRatio(351, 195, 3, full), 2)
  assert.equal(renderRatio(1248, 416, 1, full), 1)
  for (const level of [full, frames(sample, 24, 0.05), frames(sample, 24, 0.05)]) {
    const ratio = renderRatio(3840, 2160, 2, level)
    assert.ok(ratio > 0 && Math.floor(3840 * ratio) * Math.floor(2160 * ratio) <= level.pixels)
  }
})
