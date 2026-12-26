import { driveReplay, driveStep, startDrive } from './drive.js'
import { inputStrip, dashInput, driveInput, gemInput, orderInput } from './inputs.js'
import { copy, modal } from './app.js'
import { stringify } from 'yaml'
import { dropDistances, dashDuration, impactTime } from './scenes/motion.js'
import { boardGame, cascade, dash, dashHit, defense, tires } from './scenarios.js'

const $ = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const text = (selector, value) => {
  const el = $(selector)
  if (el.textContent !== String(value)) el.textContent = value
}
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const names = ['Phase Dash', 'Red Mesa', 'Gem Grove', 'Iron Pass']
const ids = ['action', 'racing', 'puzzle', 'strategy']
let feature = 0
all('.picker button').forEach(
  (button, i) =>
    (button.onclick = () => {
      feature = (feature + (i ? 1 : 3)) % 4
      const id = ids[feature]
      $('#feature').href = './#' + id
      text('#feature small', id + '  0' + (feature + 1) + ' / 04')
      text('#feature strong', names[feature])
      const hero = $('.runner')
      const file = ['main', 'rally', 'board', 'fort'][feature]
      hero.classList.toggle('preview', feature !== 0)
      $('.cover source[data-noire]').srcset = `assets/${file}-noire.webp`
      hero.src = `assets/${file}.webp`
      hero.alt = names[feature]
    }),
)
if (['#pulse', '#why'].includes(location.hash)) location.replace('playground/targeting/' + location.hash)

// Create a renderer only after an explicit interaction. A slow import must
// not restart an animation after reset or a newer input.
function player(id) {
  const el = $('#' + id + ' .demo-stage'),
    canvas = el.querySelector('canvas')
  let view,
    loading,
    request = 0,
    animation = 0
  const showInput = inputStrip(el)
  const input = (state, label = 'Your input') => showInput({ label, ...state })
  const status = el.querySelector('.stage-status')
  function say(message) {
    if (message !== status.textContent) status.textContent = message
  }
  const stop = () => {
    ++request
    cancelAnimationFrame(animation)
    if (el.hasAttribute('aria-busy')) {
      el.removeAttribute('aria-busy')
      say('')
    }
  }
  function reset() {
    stop()
    canvas.hidden = true
    el.classList.remove('live')
    say('')
  }
  async function show(run) {
    stop()
    const token = request
    if (!view) {
      el.setAttribute('aria-busy', 'true')
      say('Loading 3D…')
      try {
        loading ??= import('./stages.js').then(({ mount }) => mount(el, id))
        view = await loading
        if (token !== request) return
      } catch (error) {
        loading = null
        if (token !== request) return
        console.error(error)
        reset()
        if (id === 'racing') pause()
        if (id === 'strategy') markPlaying(false)
        say('3D unavailable. Check WebGL 2 or reload.')
        return
      }
      el.removeAttribute('aria-busy')
    }
    say('')
    canvas.hidden = false
    // Paint frame zero under the poster. Asset decoding and first-use shader
    // compilation must not use up the start of the dash or the player's turn.
    let previous
    function frame(now) {
      if (request !== token) return
      const dt = previous == null ? 0 : Math.max(0, Math.min(0.1, (now - previous) / 1000))
      previous = now
      const more = run(view, dt)
      if (request !== token) return
      if (!el.classList.contains('live')) {
        el.classList.add('live')
        previous = performance.now()
      }
      if (more) animation = requestAnimationFrame(frame)
    }
    frame(performance.now())
  }
  el.querySelector('.enlarge').onclick = async () => {
    const panel = el.parentElement
    if (document.fullscreenElement) return document.exitFullscreen()
    try {
      await panel.requestFullscreen()
    } catch {
      panel.classList.toggle('expanded')
    }
  }
  return { el, reset, show, stop, say, input, pick: (x, y) => view?.pick?.(x, y) }
}
function switches(id, change) {
  const buttons = all('#' + id + ' button')
  const choose = (i, redraw = true) => {
    buttons.forEach((b, j) => b.setAttribute('aria-pressed', i === j))
    change(i, redraw)
  }
  buttons.forEach((b, i) => (b.onclick = () => choose(i)))
  return choose
}

const action = player('action')
const damage = $('#damage')
function tune() {
  action.reset()
  const n = +damage.value
  const after = dash(n)
  action.input(dashInput(impactTime, after, 'Space'), 'Try')
  text('#amount', n)
  text('#hit', -n)
  text('#magnitude', -n)
  text('#health', after + ' / 40')
}
tune()
damage.oninput = tune
$('#copy-hit').onclick = () => copy(stringify(dashHit(+damage.value)))
$('#view-rule').onclick = () => {
  const rule = $('#tuning')
  rule.hidden = !rule.hidden
  $('#view-rule').setAttribute('aria-expanded', !rule.hidden)
  text('#view-rule span', rule.hidden ? 'Show YAML' : 'Hide YAML')
}
$('#action .rewind').onclick = () => {
  damage.value = 40
  tune()
}
$('#attack').onclick = () => triggerDash('Dash')
function triggerDash(key) {
  let t = 0
  const health = dash(+damage.value)
  action.input(dashInput(0, health, key))
  action.show(({ draw }, dt) => {
    t = reduced.matches ? dashDuration : Math.min(dashDuration, t + dt)
    action.input(dashInput(t, health, key))
    draw({ t, health }, dt)
    if (t >= impactTime) action.say(health ? health + ' HP remaining' : 'Drone defeated')
    return t < dashDuration
  })
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('.expanded')?.classList.remove('expanded')
  if (e.code !== 'Space' || e.repeat) return
  if (e.target === $('#attack')) {
    e.preventDefault()
    triggerDash('Space')
    return
  }
  if (e.target.closest('button,a,input,summary,dialog')) return
  const r = action.el.getBoundingClientRect()
  if (
    e.target === action.el ||
    (e.target === document.body && r.top < innerHeight * 0.75 && r.bottom > innerHeight * 0.25)
  ) {
    e.preventDefault()
    triggerDash('Space')
  }
})

const race = player('racing'),
  traction = tires(),
  keys = new Set()
let moving = false,
  mud = true,
  modifiers,
  car = startDrive()
const keyLabels = {}
function drivingInput() {
  race.input(driveInput({ mud, grip: modifiers.grip, keys }, keyLabels))
}
function drive() {
  race.show(({ draw }, dt) => {
    car = driveStep(car, dt, keys, { ...modifiers, mud })
    drivingInput()
    text('.speed b', Math.round(car.speed))
    draw({ ...car, mud, grip: modifiers.grip }, dt)
    return moving
  })
}
const terrain = switches('terrain', (i, redraw) => {
  mud = i === 0
  modifiers = traction(mud)
  text('#factor', mud ? '× 0.40' : '× 1.00')
  text('#grip', modifiers.grip.toFixed(2))
  drivingInput()
  if (redraw) drive()
})
modifiers = traction(true)
drivingInput()
function pause() {
  moving = false
  keys.clear()
  drivingInput()
  race.stop()
  $('#drive').setAttribute('aria-pressed', false)
  text('#drive span', 'Drive car')
}
$('#drive').onclick = () => {
  if (moving) return pause()
  moving = true
  $('#drive').setAttribute('aria-pressed', true)
  text('#drive span', 'Pause')
  race.el.focus({ preventScroll: true })
  drive()
}
$('#racing .rewind').onclick = () => {
  pause()
  car = startDrive()
  terrain(0, false)
  race.reset()
  text('.speed b', 86)
}
$('#inspect').onclick = () =>
  modal(
    'Tire grip',
    `<p>UGAS multiplies separate modifier channels. The sport upgrade stays active on both surfaces.</p><pre>Base grip       1.00
Upgrades      × 1.10
Surface       × ${mud ? '0.40' : '1.00'}
Current grip    ${modifiers.grip.toFixed(2)}
Max speed       ${modifiers.maxSpeed} km/h</pre><a class="link" href="${document.documentElement.dataset.spec}genres/racing/index.html">Racing pack →</a>`,
  )
const key = (e) =>
  ({ ArrowLeft: 'a', ArrowRight: 'd', ArrowUp: 'w', ArrowDown: 's' })[e.key] || e.key.toLowerCase()
document.addEventListener('keydown', (e) => {
  if (!moving || !e.target.closest('#racing') || !['w', 'a', 's', 'd', 'shift'].includes(key(e))) return
  e.preventDefault()
  keyLabels[key(e)] = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }[e.key]
  keys.add(key(e))
  drivingInput()
})
window.addEventListener('keyup', (e) => keys.delete(key(e)))
window.addEventListener('blur', () => keys.clear())
for (const b of all('[data-key]')) {
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId)
    if (!moving) $('#drive').click()
    keyLabels[b.dataset.key] = b.textContent
    keys.add(b.dataset.key)
    drivingInput()
  }
  b.onlostpointercapture = () => {
    keys.delete(b.dataset.key)
    drivingInput()
  }
}

const puzzle = player('puzzle'),
  sample = cascade()
let game,
  selected = -1,
  step = -1,
  previous,
  log = [],
  busy = false,
  cursor = 0
function score(events, moves, total) {
  $('.combo').innerHTML = events
    .map(
      ({ label, points, time }, i) =>
        `<li class="${i === events.length - 1 ? 'active' : ''}"><time>${time}</time>${label}<b>+${points}</b></li>`,
    )
    .join('')
  const last = events.at(-1)
  text(
    '#formula',
    last ? '100 base × ' + last.combo + ' combo × ' + last.factor + ' chain' : 'Choose two adjacent gems.',
  )
  text('#total', total)
  text('#score', total)
  text('#left', moves)
  text('#swaps', 25 - moves)
}
const demo = sample.map((event, i) => ({
  ...event,
  time: ['0.0 s', '1.0 s', '1.2 s'][i],
  label: ['First swap', 'Second swap', 'Cascade'][i],
}))
function clearBoard() {
  puzzle.reset()
  game = null
  selected = -1
  step = -1
  busy = false
  cursor = 0
  log = []
  puzzle.input(gemInput([1, 7]), 'Try')
  score(demo, 23, demo.at(-1).total)
  text('#step-combo span', 'Step through the cascade')
  text('#board span', 'Play board')
}
clearBoard()
$('#puzzle .rewind').onclick = clearBoard
$('#step-combo').onclick = () => {
  const next = (step + 1) % demo.length
  clearBoard()
  step = next
  const event = demo[step]
  puzzle.input(gemInput(step ? [15, 21] : [1, 7], event, step < 2), 'Replay inputs')
  score(demo.slice(0, step + 1), step ? 23 : 24, event.total)
  text('#step-combo span', step === 2 ? 'Replay first swap' : 'Next match')
  puzzle.show(({ draw }) => {
    draw(event)
    puzzle.say(event.label + '  +' + event.points)
  })
}
function drawBoard() {
  puzzle.show(({ draw }) => {
    draw({ cells: game.cells, hits: [], selected, cursor })
    puzzle.say(
      game.stats.score >= 1000
        ? 'Level cleared!'
        : !game.stats.moves
          ? 'Out of moves'
          : selected < 0
            ? 'Pick a gem'
            : 'Choose a neighbor',
    )
  })
}
$('#board').onclick = () => {
  clearBoard()
  game = boardGame()
  previous = performance.now()
  puzzle.input(gemInput([1, 7]), 'Try')
  score([], 25, 0)
  text('#board span', 'New game')
  puzzle.el.focus({ preventScroll: true })
  drawBoard()
}
function select(i) {
  if (!game || busy || i < 0 || game.stats.score >= 1000 || game.stats.moves === 0) return
  cursor = i
  if (selected === i) {
    selected = -1
    puzzle.input(gemInput([i]))
    drawBoard()
    return
  }
  const now = performance.now()
  game.stats.advance((now - previous) / 1000)
  previous = now
  const swap = [selected, i]
  const events = selected < 0 ? null : game.play(selected, i)
  if (!events) {
    selected = i
    puzzle.input(gemInput([i], null, true))
    drawBoard()
    return
  }
  selected = -1
  puzzle.input(gemInput(swap, null, true))
  const drops = events.map((e) => dropDistances(e.hits))
  let tick = 0,
    index = -1
  busy = true
  puzzle.show(({ draw }, dt) => {
    tick += dt
    if (!reduced.matches && tick < 0.14) {
      draw({ cells: events[0]?.cells ?? game.cells, swap, progress: tick / 0.14 }, dt)
      return true
    }
    const phase = (tick - 0.14) / 0.35
    const n = reduced.matches ? events.length : Math.floor(phase)
    if (n !== index) {
      for (let j = index + 1; j <= Math.min(n, events.length - 1); j++) {
        log.push({ ...events[j], time: 'Move ' + (25 - game.stats.moves), label: j ? 'Cascade' : 'Swap' })
      }
      index = n
      const result = gemInput(swap, events[n] ?? events.at(-1))
      if (!events.length) result.value = 'No match'
      puzzle.input(result)
      score(log.slice(-3), game.stats.moves, events[n]?.total ?? game.stats.score)
    }
    const event = events[n]
    if (!event) {
      busy = false
      previous = performance.now()
      drawBoard()
      return false
    }
    const progress = (phase - n - 0.5) * 2
    if (progress < 0) draw(event, dt)
    else draw({ cells: events[n + 1]?.cells ?? game.cells, fall: drops[n], progress }, dt)
    puzzle.say('+' + event.points)
    return true
  })
}

puzzle.el.querySelector('canvas').onclick = (e) => select(puzzle.pick(e.clientX, e.clientY) ?? -1)
puzzle.el.onkeydown = (e) => {
  if (!game || busy || e.target !== puzzle.el) return
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: 6, ArrowUp: -6 }[e.key]
  if (delta) {
    cursor = Math.min(35, Math.max(0, cursor + delta))
    drawBoard()
  } else if (e.key === 'Enter' || e.key === ' ') select(cursor)
  else return
  e.preventDefault()
}

const strategy = player('strategy')
const slider = $('.timeline input'),
  toggle = $('#play-time')
const records = { build: defense('build'), train: defense('train') }
let record = records.build,
  time = 25,
  playing = false,
  rate = 1
function timeline() {
  const { start, ready, frames } = record
  const t = Math.floor(time)
  slider.value = t
  text('#clock', '00:' + String(t).padStart(2, '0') + ' / 00:40')
  text('#minerals', frames[t].minerals)
  text('#supply', frames[t].supply)
  const end = Math.max(ready.Build, ready.Train)
  text('#eta', t < end ? end - t + ' s' : 'Ready')
  $('#verdict').classList.toggle('late', end > 32)
  text(
    '#verdict',
    end <= 32
      ? 'Both defenses are ready ' + (32 - end) + ' s before enemies reach the base.'
      : 'The turret finishes ' + (end - 32) + ' s after enemies reach the base.',
  )
  const windows = [
    [start.Build, ready.Build],
    [start.Train, ready.Train],
    [32, 40],
  ]
  all('.track b').forEach((b, i) => {
    b.style.marginLeft = windows[i][0] * 2.5 + '%'
    b.style.width = (windows[i][1] - windows[i][0]) * 2.5 + '%'
  })
}
function markPlaying(on) {
  playing = on
  toggle.setAttribute('aria-pressed', on)
}
function replay() {
  strategy.show(({ draw }, dt) => {
    if (playing) time = Math.min(40, time + dt * rate)
    if (+slider.value !== Math.floor(time)) timeline()
    strategy.input(orderInput(record, time), 'Replay inputs')
    draw({ time, ...record }, dt)
    if (time >= 40) markPlaying(false)
    return playing
  })
}
function verify() {
  const rerun = defense(record.order)
  text('#verified', JSON.stringify(record) === JSON.stringify(rerun) ? '✓ Replay matches' : 'Replay differs')
}
const selectOrder = switches('order', (i) => {
  markPlaying(false)
  record = i ? records.train : records.build
  verify()
  timeline()
  replay()
})
verify()
timeline()
strategy.input(orderInput(record, time), 'Replay inputs')
toggle.onclick = () => {
  if (time >= 40) time = 0
  markPlaying(!playing)
  replay()
}
$('#strategy .rewind').onclick = () => {
  time = 0
  markPlaying(false)
  replay()
}
$('#next-time').onclick = () => {
  markPlaying(false)
  time = Math.min(40, Math.floor(time) + 1)
  replay()
}
$('#rate').onclick = () => {
  rate = rate === 4 ? 1 : rate * 2
  text('#rate', rate + '×')
}
slider.oninput = () => {
  markPlaying(false)
  time = +slider.value
  timeline()
  replay()
}
$('#compare').onclick = () =>
  modal(
    'At 32 seconds',
    Object.values(records)
      .map(
        ({ order, ready }) =>
          `<h3>${order === 'build' ? 'A · Build first' : 'B · Train first'}</h3><p>Unit ready at ${ready.Train} s. Turret ready at ${ready.Build} s. ${ready.Build <= 32 ? 'Both are ready.' : 'The turret is still under construction.'}</p>`,
      )
      .join(''),
  )
$('#script').onclick = () =>
  modal(
    'Replay inputs',
    `<p>Orders run as soon as the commander can afford them. Income ticks before spending.</p><pre>${JSON.stringify({ initialMinerals: 50, harvesters: 2, orders: record.start, enemyArrival: 32, readyAt: record.ready }, null, 2)}</pre><a href="agents/#playtesting" class="link">Agent playtesting →</a>`,
  )
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries)
    if (!entry.isIntersecting) {
      if (entry.target === race.el && moving) pause()
      if (entry.target === strategy.el && playing) {
        markPlaying(false)
        strategy.stop()
      }
    }
})
observer.observe(race.el)
observer.observe(strategy.el)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return
  if (moving) pause()
  if (playing) {
    markPlaying(false)
    strategy.stop()
  }
})

// Direct chapter links keep their lightweight artwork. The review's Play
// button opens that one scene, ready for the player, without autoplay.
const params = new URLSearchParams(location.search)
const play = params.get('play')
if (play && location.hash === '#' + play) {
  const at = Number(params.get('at'))
  if (play === 'action') {
    damage.value = params.get('damage') === '20' ? 20 : 40
    tune()
    action.show(({ draw }) => draw({ t: 0, health: dash(+damage.value) }))
  } else if (play === 'racing') {
    car = driveReplay()(at >= 0 && at <= 8 ? at : 0)
    terrain(car.mud ? 0 : 1, false)
    text('.speed b', Math.round(car.speed))
    race.show(({ draw }) => draw(car))
  } else if (play === 'puzzle') {
    $('#board').click()
  } else if (play === 'strategy') {
    if (params.has('at') && at >= 0 && at <= 40) time = at
    selectOrder(params.get('order') === 'train' ? 1 : 0)
  }
}
