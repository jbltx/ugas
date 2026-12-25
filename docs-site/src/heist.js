import { stringify } from 'yaml'
import { modal, download, read, save, notify } from './app.js'
import { version, runtimeVersion } from './rules.js'
import {
  batch,
  chapters,
  edit,
  entities,
  field,
  focusSeconds,
  heatLimit,
  initial,
  journey,
  lane,
  legSeconds,
  ruleset,
  simulate,
  span,
} from './simulation.js'
import { codes, record, restore } from './casebook.js'
import { board, futures, trials, casebook, inspection, instructions } from './heist-ui.js'
import { harborView } from './harbor.js'

const $ = (selector) => document.querySelector(selector)
const canvas = $('#harbor canvas')
const game = $('#game')
const showStage = () => {
  if (game.getBoundingClientRect().top < 0) game.scrollIntoView({ block: 'start' })
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const dialog = $('#modal')
const state = restore(read(ruleset))
const persist = () => save(ruleset, JSON.stringify(state))
const views = ['board', 'futures', 'trials', 'casebook']
const route = () => (views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'board')
let draw
try {
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false })
  if (context) draw = harborView(canvas, context)
} catch (error) {
  console.warn('Using the overhead harbor map.', error)
}

// The overhead view shares the world anchor, branching geometry and controls.
function fallback() {
  canvas.hidden = true
  const map = $('.map-fallback')
  map.hidden = false
  const paths = [0, 1].map((r) =>
    Array.from({ length: 97 }, (_, j) => `${j / 2},${lane(j / 2, r)}`).join(' '),
  )
  map.innerHTML = `<svg viewBox="-4 -34 54 68" preserveAspectRatio="none">
    ${paths.map((p) => `<polyline points="${p}" stroke="#686867" stroke-width="5.2"/>`).join('')}
    <polyline class="selected-lane" stroke="#ff4837" stroke-dasharray="1 .6" stroke-width=".6"/>
    <g class="van"><rect x="-2.4" y="-1.2" width="4.8" height="2.4" rx=".3" fill="#fff"/>
    <rect x=".8" y="-1.1" width=".6" height="2.2" fill="#111"/><circle cx="-.9" r=".7" fill="#de281b"/></g></svg>`
  draw = ({ snapshot, plan, leg }) => {
    const [x, , z] = snapshot.instances[0].position
    $('.selected-lane').setAttribute('points', paths[plan[leg].route])
    $('.van').setAttribute('transform', `translate(${x - leg * span} ${z})`)
    return [
      [65, 37],
      [65, 63],
    ]
  }
}
if (!draw) fallback()
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  fallback()
  render()
})

// Browser storage only holds inputs. Keep the expensive batches in memory across edits.
const cache = new Map()
function stats(plan, first = 1) {
  const key = first + JSON.stringify(plan)
  if (!cache.has(key)) {
    if (cache.size >= 36) cache.delete(cache.keys().next().value)
    cache.set(key, batch(plan, first))
  }
  return cache.get(key)
}

let playback = null,
  manual = false,
  speed = 1,
  selection = state.leg,
  camera = 'harbor'
let ambient = 0,
  motion = !reduced.matches,
  sound = false,
  audio
let still,
  lastFrame = 0,
  lastDraw = 0,
  dirty = true
const active = () => playback || state
function tone(frequency) {
  if (!audio || !sound) return
  const osc = audio.createOscillator(),
    gain = audio.createGain()
  osc.type = 'triangle'
  osc.frequency.value = frequency
  osc.connect(gain).connect(audio.destination)
  gain.gain.setValueAtTime(0.14, audio.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.36)
  osc.start()
  osc.stop(audio.currentTime + 0.37)
}
function go(view) {
  if (route() !== view) location.hash = view
  else render()
}
function begin(entry, leg, replay) {
  const { seed } = entry
  const plan = !replay && manual ? edit(entry.plan, leg, { trigger: 60 }) : entry.plan
  const result = simulate(plan, seed)
  const stop = result.failed
  const end = stop === null ? legSeconds * plan.length : stop * legSeconds + result.trace.at(-1).arrival
  playback = {
    plan,
    seed,
    leg,
    replay,
    run: journey(plan, seed),
    paused: false,
    waiting: !replay && manual,
    time: leg * legSeconds,
    end: replay ? end : (leg + 1) * legSeconds,
  }
  camera = reduced.matches ? 'map' : 'follow'
  lastFrame = performance.now()
  tone(147)
  go('board')
  if (matchMedia('(max-width:900px)').matches && innerHeight < game.offsetHeight + game.offsetTop)
    game.scrollIntoView({ block: 'start' })
  else showStage()
}
function leave() {
  playback = null
  camera = 'harbor'
}
function fork(entry, i) {
  state.seed = entry.seed
  state.plan = entry.plan
  state.leg = i
  state.finished = false
  selection = i
  leave()
  persist()
  go('board')
}
function change(i, patch) {
  state.plan = edit(state.plan, i, patch)
  state.leg = Math.min(state.leg, i)
  state.finished = false
  persist()
  render()
}
function finish(result) {
  state.plan = playback.plan
  const done = result.failed !== null || state.leg === chapters.length - 1
  if (done) record(state, result)
  else state.leg++
  selection = state.leg
  leave()
  persist()
  render()
  showStage()
  if (done) tone(result.take ? 587 : 82)
}
function inspectData() {
  const { plan, leg } = active()
  modal(
    'VaultTruck · Harbor',
    `<p>UGAS ${version} · @ugas/runtime ${runtimeVersion}</p>
    <p>At the checkpoint, the host subtracts active, in-range Cover from road risk. Heat and Loot change through instant effects. Four heat ends the run.</p>
    <pre id="field-source"></pre>
    <details><summary>Viewer snapshot</summary><pre id="snapshot"></pre></details>
    <div class="row">${button('export', 'Download trials')}</div>`,
  )
  $('#field-source').textContent = stringify(field(plan[leg], leg))
  $('#snapshot').textContent = JSON.stringify((playback?.run || still).world.getSnapshot(), null, 2)
}
const button = (id, label) => `<button class="btn" data-game="${id}">${label}</button>`

function render() {
  const view = route()
  game.dataset.view = view
  dirty = true
  document.querySelectorAll('.local nav a').forEach((a) => {
    if (a.hash === '#' + view) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  })
  const root = $('#console')
  if (view !== 'board') {
    root.innerHTML = { futures, trials, casebook }[view](state, selection, stats)
    return
  }
  const current = active()
  const phase = playback ? (playback.replay ? 'replay' : 'drive') : state.finished ? 'report' : 'plan'
  game.dataset.phase = phase
  if (!playback) {
    still = journey(state.plan, state.seed)
    still.advanceTo(state.finished ? legSeconds * chapters.length : legSeconds * state.leg)
  }
  root.innerHTML = board({
    current,
    phase,
    manual,
    speed,
    paused: playback?.paused,
    end: playback?.replay ? playback.end : legSeconds,
    result: (playback?.run || still).result(),
    mode: camera,
    sound,
    motion,
    webgl: !canvas.hidden,
    score: phase === 'plan' ? stats(state.plan, 1001).escaped : 0,
  })
  update()
}
function update() {
  const { plan, leg } = active()
  const run = playback?.run || still
  const snapshot = playback ? run.advanceTo(playback.time) : run.world.getSnapshot()
  const { Heat, Loot, Range, Cover, Focus } = snapshot.instances[0].attributes
  const result = run.result()
  const step = result.trace[leg]
  const set = (selector, value) => {
    const el = $(selector)
    if (el && el.textContent !== value) el.textContent = value
  }
  set('#loot', '$' + (result.failed === null ? Loot : 0).toLocaleString('en-US'))
  set('#heat-count', Math.min(heatLimit, Heat) + ' / ' + heatLimit)
  document.querySelectorAll('.heat-meter i').forEach((bar, i) => bar.classList.toggle('hot', i < Heat))
  if (playback) {
    const { time, replay, waiting } = playback
    const local = time - leg * legSeconds
    const elapsed = replay ? time : local
    const input = run.inputs[leg]
    $('#timeline').value = elapsed
    set('#time-now', elapsed.toFixed(1) + ' s')
    set('#readout', `Range ${Range} m  /  Cover ${Cover + Focus} pts`)
    set(
      '#signal',
      step
        ? `${step.spotted ? 'Spotted · +' + step.added + ' heat' : 'Clear · +$' + step.gain.toLocaleString('en-US')} — ${step.reason}`
        : `Checkpoint in ${Math.max(0, input.arrival - local).toFixed(1)} s · ${input.distance} m away`,
    )
    const checkpoint = $('#checkpoint')
    const perfect =
      waiting && !step && Math.round(input.arrival * 10) - Math.floor(local * 10) < focusSeconds * 10
    checkpoint.hidden = !step && !perfect
    checkpoint.classList.toggle('warning', !!step?.spotted)
    set(
      '#checkpoint',
      perfect
        ? 'Deploy now · +20 cover'
        : step
          ? step.spotted
            ? 'Spotted · +' + step.added + ' heat'
            : (step.focus ? 'Perfect timing' : 'Clear') + ' · +$' + step.gain.toLocaleString('en-US')
          : '',
    )
    const cast = $('[data-game=cast]')
    if (cast) {
      cast.classList.toggle('perfect', perfect)
      if (!waiting || step)
        set('#cast-hint', step?.focus ? 'Perfect timing · +20 cover' : step?.reason || 'Move deployed')
      cast.disabled = !waiting || !!step || playback.paused
      if (step && waiting) cast.textContent = 'Missed the window'
      else if (!waiting) cast.textContent = 'Deployed at ' + (plan[leg].trigger / 10).toFixed(1) + ' s'
    }
    if (!replay && step && !playback.notified) {
      playback.notified = true
      tone(step.spotted ? 98 : 440)
    }
  }
  const points = draw({
    plan,
    leg,
    snapshot,
    cue: run.world.activeCues()[0]?.tag,
    mode: camera,
    time: ambient,
    alarm: step?.spotted,
    done: !playback && state.finished,
  })
  document.querySelectorAll('[data-marker]').forEach((b) => {
    const p = points?.[+b.dataset.marker]
    b.hidden = !p || (camera === 'follow' && !canvas.hidden)
    if (!p) return
    b.style.left = `${p[0]}%`
    b.style.top = `${p[1]}%`
  })
  dirty = false
}
function seek(time, scrubbing = false) {
  const p = playback
  if (time < p.time) p.run = journey(p.plan, p.seed)
  p.time = Math.min(p.end, time)
  const leg = p.replay ? Math.min(Math.floor(p.time / legSeconds), chapters.length - 1) : p.leg
  const stopped = p.replay && p.time === p.end && !p.paused
  if (stopped) p.paused = true
  if (scrubbing) {
    p.leg = leg
    update()
  } else if (leg !== p.leg || stopped) {
    p.leg = leg
    render()
  } else update()
  if (!p.replay) {
    const result = p.run.result()
    if (result.failed !== null || p.time === p.end) finish(result)
  }
}
function frame(now) {
  requestAnimationFrame(frame)
  const dt = Math.min(0.25, Math.max(0, now - lastFrame) / 1000)
  lastFrame = now
  if (document.hidden || route() !== 'board' || game.dataset.view !== 'board' || dialog.open) return
  if (motion) ambient += dt
  if (playback && !playback.paused) seek(playback.time + dt * speed)
  else if (dirty || (motion && now - lastDraw > 65)) {
    update()
    lastDraw = now
  }
}
function cast() {
  const p = playback
  if (!p?.waiting || p.paused || p.run.result().trace[p.leg]) return
  const trigger = Math.floor((p.time - p.leg * legSeconds) * 10)
  p.plan = edit(p.plan, p.leg, { trigger })
  p.waiting = false
  p.run = journey(p.plan, p.seed)
  tone(294)
  update()
}
function dispatch(id) {
  const [action, value, index] = id.split('-')
  const i = state.leg
  if (dialog.open && action !== 'export') dialog.close()
  if (views.includes(action)) {
    if (action === 'futures') selection = i
    go(action)
    return
  }
  switch (action) {
    case 'road':
      change(i, { route: +value })
      break
    case 'move':
      change(i, { move: +value })
      break
    case 'radius':
    case 'duration':
      change(i, {
        [action]: state.plan[i][action] + (value === 'up' ? 1 : -1) * (action === 'radius' ? 5 : 1),
      })
      break
    case 'auto':
      manual = false
      change(i, { trigger: 15 })
      break
    case 'manual':
      manual = true
      render()
      break
    case 'drive':
      begin(state, i, false)
      break
    case 'cast':
      cast()
      break
    case 'stop':
      leave()
      render()
      break
    case 'skip':
      seek(playback.end)
      break
    case 'speed':
      speed = speed === 1 ? 2 : speed === 2 ? 0.5 : 1
      render()
      break
    case 'pause':
      if (playback.time === playback.end) seek(0)
      playback.paused = !playback.paused
      render()
      break
    case 'camera':
      camera = camera === 'harbor' ? 'map' : camera === 'map' ? 'follow' : 'harbor'
      render()
      break
    case 'sound':
      audio ??= new AudioContext()
      audio.resume()
      sound = !sound
      tone(330)
      render()
      break
    case 'motion':
      motion = !motion
      render()
      break
    case 'driver':
      modal(
        'Choose a driver',
        `<p>Switching drivers restarts this plan at the first fork. Each number has fixed checkpoint inputs.</p><div class="driver-grid pick-driver">${Array.from({ length: 100 }, (_, j) => `<button data-game="take-${j + 1}" aria-pressed="${state.seed === j + 1}">${j + 1}</button>`).join('')}</div>${button('next', 'Next driver')}`,
      )
      break
    case 'help':
      modal('How to play', instructions)
      break
    case 'fullscreen':
      if (document.fullscreenElement) document.exitFullscreen()
      else if (document.documentElement.requestFullscreen)
        document.documentElement.requestFullscreen().catch(() => notify('Fullscreen unavailable'))
      else document.body.classList.toggle('immersive')
      break
    case 'leg':
      selection = +value
      render()
      break
    case 'choice':
      change(selection, { route: Math.floor(+value / 3), move: +value % 3 })
      break
    case 'pin':
    case 'unpin':
      state.pin = action === 'pin' ? state.plan : null
      persist()
      render()
      break
    case 'time':
      change(selection, { duration: +value })
      break
    case 'inspect':
      modal('Driver ' + String(value).padStart(3, '0'), inspection(state.plan, state.pin, +value))
      break
    case 'next':
      fork({ ...state, seed: (state.seed % 100) + 1 }, 0)
      break
    case 'branch':
    case 'take':
      fork({ ...state, seed: +value }, +index || 0)
      break
    case 'fork':
      fork(active(), +value)
      break
    case 'replay':
      begin({ ...state, seed: +value }, 0, true)
      break
    case 'compare':
      begin({ plan: state.pin, seed: +value }, 0, true)
      break
    case 'load':
      fork(state.history[+value], 0)
      break
    case 'watch':
      begin(state.history[+value], 0, true)
      break
    case 'ending': {
      const code = codes[+value]
      if (state.best[code]) begin(state.best[code], 0, true)
      else
        fork(
          { seed: state.seed, plan: state.plan.map((l, j) => ({ ...l, route: code[j] === 'A' ? 0 : 1 })) },
          0,
        )
      break
    }
    case 'data':
      inspectData()
      break
    case 'export': {
      const { plan, seed } = active()
      download(
        'heist-trials.json',
        JSON.stringify(
          {
            ruleset,
            spec: version,
            runtime: runtimeVersion,
            seed,
            plan,
            chapters,
            entities,
            effects: plan.map(field),
            selected: simulate(plan, seed),
            pinned: state.pin,
            comparison: stats(state.pin || initial),
            forecast: stats(plan, 1001),
            trials: stats(plan),
          },
          null,
          2,
        ),
      )
      break
    }
  }
}

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-game]')
  if (!button) return
  const id = button.dataset.game
  dispatch(id)
  if (!event.detail && !button.isConnected && !dialog.open) {
    const focus = button.classList.contains('road')
      ? $('.road[data-game="' + id + '"]')
      : $(`[data-game="${id}"]:not([hidden])`) || $('.h-primary')
    focus?.focus({ preventScroll: true })
  }
})
document.addEventListener('keydown', (event) => {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.altKey ||
    event.metaKey ||
    event.ctrlKey ||
    dialog.open ||
    route() !== 'board' ||
    event.target.closest('input,select,textarea,button,a,summary')
  )
    return
  const key = event.key.toLowerCase()
  if (key === ' ') {
    event.preventDefault()
    if (playback)
      dispatch(
        playback.waiting && !playback.paused && !playback.run.result().trace[playback.leg] ? 'cast' : 'pause',
      )
    else if (!state.finished) dispatch('drive')
  } else if (!playback && !state.finished) {
    if (key === 'a' || key === 'b') change(state.leg, { route: key === 'b' ? 1 : 0 })
    if (['1', '2', '3'].includes(key)) change(state.leg, { move: +key - 1 })
  }
})
game.addEventListener('input', (e) => {
  if (e.target.id !== 'timeline' || !playback?.replay) return
  playback.paused = true
  seek(+e.target.value, true)
})
game.addEventListener('change', (e) => {
  if (e.target.id === 'timeline' && playback?.replay) {
    render()
    $('#timeline').focus({ preventScroll: true })
  }
})
window.addEventListener('hashchange', () => {
  if (route() !== 'board') {
    leave()
    selection = state.leg
  }
  render()
  window.scrollTo(0, 0)
})
document.addEventListener('fullscreenchange', () =>
  document.body.classList.toggle('immersive', !!document.fullscreenElement),
)
new ResizeObserver(() => {
  dirty = true
}).observe(canvas)
render()
requestAnimationFrame(frame)
