import * as T from 'three'
import { createSanctum } from './world.js'
import { path } from './materials.js'
import { company, actors, relics } from './cast.js'
import { spells, weather } from './magic.js'

const $ = (s) => document.querySelector(s)
const icons = __SANCTUM_ICONS__
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icons[el.dataset.icon]
const canvas = $('canvas')
const prefersStill = matchMedia('(prefers-reduced-motion: reduce)').matches
let paused = prefersStill
const tabs = [
  ['world', 'landmark', 'World', ['empty', 'awake']],
  ['hero', 'user-round', 'Hero', ['wanderer']],
  ['enemies', 'ghost', 'Enemies', actors.slice(1)],
  ['relics', 'gem', 'Relics', relics],
  ['magic', 'wand-sparkles', 'Magic', ['cast', 'strike', 'heal']],
]
const subjects = {
  empty: ['Empty', 'The Ember Sanctum', 'A silent sanctuary above the clouds.'],
  awake: ['Awakened', 'The Ember Sanctum', 'The last crossing between the peaks.'],
  wanderer: ['Wanderer', 'The Wanderer', 'An oath in ivory and ember.'],
  guardian: ['Guardian', 'Stone Guardian', 'The first line of the old order.'],
  oracle: ['Oracle', 'Veil Oracle', 'A keeper of the violet flame.'],
  sentinel: ['Sentinel', 'Sun Sentinel', 'The last sovereign of the pass.'],
  brand: ['Sword', 'Emberbrand', 'A shard of sunlight forged into steel.'],
  coffer: ['Chest', 'Reliquary', 'The seal still holds.'],
  elixir: ['Elixir', 'Ruby Elixir', 'A single draught of distilled sunlight.'],
  beacon: ['Shrine', 'Waystone', 'A beacon for those who cross the fog.'],
  cast: ['Arcane pulse', 'Arcane pulse', 'A burst of energy drawn from the sanctuary.'],
  strike: ['Flame strike', 'Flame strike', 'Two arcs of fire in a single flourish.'],
  heal: ['Restoration', 'Restoration', 'The Wanderer draws light inward to mend their wounds.'],
}
const motions = { idle: 'Idle', run: 'Run', strike: 'Strike', cast: 'Cast', fall: 'Fall' }
function button(label, fn, pressed, decoration = '') {
  const b = document.createElement('button')
  b.type = 'button'
  b.setAttribute('aria-pressed', pressed)
  b.innerHTML = decoration + label
  b.onclick = fn
  return b
}
function control(id, label, icon) {
  const el = $(id)
  el.innerHTML = icons[icon]
  el.title = label
  el.setAttribute('aria-label', label)
}
async function start() {
  const { renderer, scene, camera, art, island, background, light, portal } = await createSanctum(
    canvas,
    (f) => {
      $('progress').value = f
    },
  )
  const display = company(scene, art),
    air = weather(scene),
    effect = spells(scene, art)
  let mode = '',
    subject = '',
    action = 'idle',
    time = 0,
    elapsed = 0,
    night = false
  let focal = new T.Vector3(),
    rotation = 0,
    tilt = 0,
    zoom = 1,
    dragX = 0,
    dragY = 0,
    distance = 0
  const defaults = () => {
    dragX = dragY = 0
    zoom = 1
  }
  const reset = () => {
    defaults()
    distance = 0
  }
  function theme(value) {
    night = value === 'night'
    document.documentElement.dataset.theme = value
    for (const button of document.querySelectorAll('[data-sky]'))
      button.setAttribute('aria-pressed', button.dataset.sky === value)
    light(value)
  }
  function select(next, chosen, move = 'idle') {
    const tab = tabs.find((t) => t[0] === next)
    const selected = chosen ?? (next === 'world' ? 'awake' : tab[3][0])
    if (next !== mode) defaults()
    mode = next
    subject = selected
    action = move
    elapsed = paused ? 1.94 : 0
    const [, title, copy] = subjects[subject]
    const current = document.activeElement?.textContent
    $('nav').replaceChildren(
      ...tabs.map(([key, icon, label]) =>
        button(label, () => select(key), mode === key, '<b>' + icons[icon] + '</b>'),
      ),
    )
    $('#caption').textContent = 'Journey  /  0' + (tabs.indexOf(tab) + 1) + '  ' + tab[2]
    $('h1').textContent = title
    $('#line').textContent = night && mode === 'hero' ? 'An oath in obsidian and ember.' : copy
    $('#choices').replaceChildren()
    if (tab[3].length > 1)
      for (const id of tab[3]) {
        const picture = ['relics', 'enemies'].includes(mode)
          ? '<img alt="" src="' + path + id + '.webp">'
          : ''
        $('#choices').append(button(subjects[id][0], () => select(mode, id), subject === id, picture))
      }
    $('#tools').replaceChildren()
    if (['hero', 'enemies'].includes(mode)) {
      for (const [motion, label] of Object.entries(motions)) {
        if (
          mode === 'enemies' &&
          motion !== 'idle' &&
          motion !== 'fall' &&
          motion !== (subject === 'oracle' ? 'cast' : 'strike')
        )
          continue
        $('#tools').append(button(label, () => select(mode, subject, motion), action === motion))
      }
    }
    if (current)
      Array.from(document.querySelectorAll('nav button,footer button'))
        .find((b) => b.textContent === current)
        ?.focus({ preventScroll: true })
    const url = new URL(location.href)
    url.hash = [mode, subject, action].join('/')
    history.replaceState(null, '', url)
  }
  const [tab, item, motion] = location.hash.slice(1).split('/')
  const section = tabs.find((t) => t[0] === tab) ?? tabs[0]
  const urlTheme = new URLSearchParams(location.search).get('theme')
  theme(urlTheme === 'noire' ? 'night' : 'frost')
  select(
    section[0],
    section[3].includes(item) ? item : null,
    Object.hasOwn(motions, motion) ? motion : 'idle',
  )
  for (const b of document.querySelectorAll('[data-sky]'))
    b.onclick = () => {
      theme(b.dataset.sky)
      if (mode === 'hero')
        $('#line').textContent = night ? 'An oath in obsidian and ember.' : subjects.wanderer[2]
      const url = new URL(location)
      if (night) url.searchParams.set('theme', 'noire')
      else url.searchParams.delete('theme')
      history.replaceState(null, '', url)
    }
  const pause = () => control('#pause', paused ? 'Resume motion' : 'Pause motion', paused ? 'play' : 'pause')
  pause()
  $('#pause').onclick = () => {
    paused = !paused
    pause()
  }
  $('#center').onclick = reset
  $('#full').hidden = !document.fullscreenEnabled
  if (!document.fullscreenEnabled) $('#full').remove()
  else {
    $('#full').onclick = () =>
      document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()
    document.onfullscreenchange = () =>
      control(
        '#full',
        document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen',
        document.fullscreenElement ? 'minimize' : 'maximize',
      )
  }
  function resize() {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false)
    camera.aspect = canvas.clientWidth / canvas.clientHeight
    camera.updateProjectionMatrix()
    background()
  }
  resize()
  window.addEventListener('resize', resize)
  const pointers = new Map()
  const separation = () => {
    const [a, b] = pointers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  const closeUp = (f) => {
    zoom = T.MathUtils.clamp(zoom * f, 0.52, 1.43)
  }
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, e)
  }
  canvas.onpointermove = (e) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    const before = pointers.size === 2 ? separation() : 0
    pointers.set(e.pointerId, e)
    if (before) closeUp(before / Math.max(1, separation()))
    else {
      dragX -= (e.x - p.x) * 0.008
      dragY = T.MathUtils.clamp(dragY + (e.y - p.y) * 0.006, -0.44, 0.75)
    }
  }
  canvas.onlostpointercapture = (e) => pointers.delete(e.pointerId)
  canvas.onwheel = (e) => {
    e.preventDefault()
    closeUp(Math.exp(e.deltaY * 0.00086))
  }
  canvas.onkeydown = (e) => {
    switch (e.key) {
      case 'ArrowLeft':
        dragX -= 0.16
        break
      case 'ArrowRight':
        dragX += 0.16
        break
      case 'ArrowUp':
        dragY = Math.min(0.75, dragY + 0.12)
        break
      case 'ArrowDown':
        dragY = Math.max(-0.44, dragY - 0.12)
        break
      case '-':
        closeUp(1.13)
        break
      case '+':
      case '=':
        closeUp(0.88)
        break
      case ' ':
        $('#pause').click()
        break
      case 'Home':
        reset()
        break
      default:
        return
    }
    e.preventDefault()
  }
  const clock = new T.Clock()
  function draw() {
    const dt = Math.min(0.08, clock.getDelta())
    if (!paused) {
      time += dt
      elapsed += dt
    }
    const world = mode === 'world',
      live = subject !== 'empty'
    const { focus, spell, phase } = display(mode, subject, action, elapsed)
    island.update(time, live, !world)
    portal.intensity = live ? 19 : 0
    air(time, night, renderer.getPixelRatio())
    effect(spell, elapsed, phase, night)
    const rise = world ? 0.638 : spell === 'heal' ? 0.35 : mode === 'magic' ? 0.49 : 0.265
    const settle = distance === 0 || prefersStill ? 1 : 1 - Math.exp(-dt * 6)
    const size = world
      ? 27.9
      : mode === 'magic'
        ? spell === 'heal'
          ? 8.35
          : 9.7
        : mode === 'relics'
          ? { brand: 6.6, coffer: 5.65, elixir: 4.6, beacon: 7.1 }[subject]
          : subject === 'sentinel'
            ? 7.62
            : action === 'run'
              ? 8.35
              : 6.24
    const width = Math.max(1, (world ? 1.21 : 0.77) / camera.aspect)
    distance += (size * Math.pow(width, world ? 0.55 : 0.9) * zoom - distance) * settle
    rotation += ((world ? 0.68 : 0.52) + dragX - rotation) * settle
    tilt += (T.MathUtils.clamp(rise + dragY, 0.14, 1.37) - tilt) * settle
    focal.lerp(focus, settle)
    camera.position.setFromSphericalCoords(distance, Math.PI * 0.5 - tilt, rotation).add(focal)
    camera.lookAt(focal)
    scene.fog.density = 0.35 / (distance + 3)
    renderer.render(scene, camera)
  }
  draw()
  $('#loading').classList.add('done')
  renderer.setAnimationLoop(draw)
}
start().catch((e) => {
  console.error(e)
  const loading = $('#loading')
  loading.querySelector('span').textContent =
    'The sanctuary could not load. Check your connection and WebGL support.'
  loading.querySelector('progress').remove()
  loading.append(button('Retry', () => location.reload(), false))
})
