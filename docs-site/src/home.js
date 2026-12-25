import { copy, modal } from './app.js'
import { stringify } from 'yaml'
import { boardGame, cascade, dash, dashHit, defense, tires } from './scenarios.js'

const $ = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const text = (selector, value) => {
  $(selector).textContent = value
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
      hero.classList.toggle('preview', feature !== 0)
      hero.src = 'assets/' + ['main', 'rally', 'board', 'fort'][feature] + '.webp'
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
    request = 0,
    animation = 0
  const say = (s) => (el.querySelector('.stage-status').textContent = s)
  const stop = () => {
    ++request
    cancelAnimationFrame(animation)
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
      say('Loading 3D…')
      try {
        const { mount } = await import('./stages.js')
        if (token !== request) return
        view = mount(el, id)
      } catch (error) {
        console.error(error)
        reset()
        say('3D unavailable. Check WebGL 2 or reload.')
        return
      }
    }
    say('')
    canvas.hidden = false
    el.classList.add('live')
    let previous = performance.now()
    function frame(now) {
      if (request !== token) return
      const dt = Math.min(0.1, (now - previous) / 1000)
      previous = now
      if (run(view, dt)) animation = requestAnimationFrame(frame)
    }
    frame(previous)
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
  return { el, reset, show, stop, say, pick: (x, y) => view?.pick?.(x, y) }
}
function switches(id, change) {
  const buttons = all('#' + id + ' button')
  const choose = (i) => {
    buttons.forEach((b, j) => b.setAttribute('aria-pressed', i === j))
    change(i)
  }
  buttons.forEach((b, i) => (b.onclick = () => choose(i)))
  return choose
}

const action = player('action')
const damage = $('#damage')
function tune() {
  action.reset()
  const n = +damage.value
  text('#amount', n)
  text('#hit', -n)
  text('#magnitude', -n)
  text('#health', dash(n) + ' / 40')
}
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
$('#attack').onclick = () => {
  let t = 0
  const health = dash(+damage.value)
  action.show(({ draw }, dt) => {
    t = reduced.matches ? 1.6 : t + dt
    draw({ t, health })
    if (t >= 0.92) action.say(health ? health + ' HP remaining' : 'Drone defeated')
    return t < 1.6
  })
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('.expanded')?.classList.remove('expanded')
  if (e.code !== 'Space' || e.repeat || e.target.closest('button,a,input,summary,dialog')) return
  const r = action.el.getBoundingClientRect()
  if (
    e.target === action.el ||
    (e.target === document.body && r.top < innerHeight * 0.75 && r.bottom > innerHeight * 0.25)
  ) {
    e.preventDefault()
    $('#attack').click()
  }
})

const race = player('racing'),
  traction = tires(),
  keys = new Set()
let moving = false,
  mud = true,
  grip,
  speed = 86,
  lane = 0,
  turn = 0,
  distance = 0,
  maxSpeed
function drive() {
  race.show(({ draw }, dt) => {
    const steer = Number(keys.has('d')) - Number(keys.has('a'))
    const slide = keys.has('shift')
    speed = Math.max(
      0,
      Math.min(maxSpeed, speed + dt * (keys.has('s') ? -100 : keys.has('w') ? 50 : speed < 86 ? 20 : -5)),
    )
    turn += (steer * (slide ? 0.64 : 0.31) - turn) * Math.min(1, dt * 5 * grip)
    lane = Math.min(5, Math.max(-5, lane + dt * turn * speed * 0.19))
    distance += (dt * speed) / 3.6
    text('.speed b', Math.round(speed))
    draw({ distance, lane, turn, mud })
    return moving
  })
}
const terrain = switches('terrain', (i) => {
  mud = i === 0
  ;({ grip, maxSpeed } = traction(mud))
  text('#factor', mud ? '× 0.40' : '× 1.00')
  text('#grip', grip.toFixed(2))
  drive()
})
;({ grip, maxSpeed } = traction(true))
function pause() {
  moving = false
  keys.clear()
  race.stop()
  text('#drive span', 'Drive car')
}
$('#drive').onclick = () => {
  if (moving) return pause()
  moving = true
  text('#drive span', 'Pause')
  race.el.focus({ preventScroll: true })
  drive()
}
$('#racing .rewind').onclick = () => {
  pause()
  speed = 86
  lane = turn = distance = 0
  terrain(0)
  race.reset()
  text('.speed b', 86)
}
$('#inspect').onclick = () =>
  modal(
    'Tire grip',
    `<p>UGAS multiplies separate modifier channels. The sport upgrade stays active on both surfaces.</p><pre>Base grip       1.00
Upgrades      × 1.10
Surface       × ${mud ? '0.40' : '1.00'}
Current grip    ${grip.toFixed(2)}
Max speed       ${maxSpeed} km/h</pre><a class="link" href="${document.documentElement.dataset.spec}genres/racing/index.html">Racing pack →</a>`,
  )
const key = (e) =>
  ({ ArrowLeft: 'a', ArrowRight: 'd', ArrowUp: 'w', ArrowDown: 's' })[e.key] || e.key.toLowerCase()
document.addEventListener('keydown', (e) => {
  if (!moving || !e.target.closest('#racing') || !['w', 'a', 's', 'd', 'shift'].includes(key(e))) return
  e.preventDefault()
  keys.add(key(e))
})
window.addEventListener('keyup', (e) => keys.delete(key(e)))
window.addEventListener('blur', () => keys.clear())
for (const b of all('[data-key]')) {
  b.onpointerdown = (e) => {
    b.setPointerCapture(e.pointerId)
    if (!moving) $('#drive').click()
    keys.add(b.dataset.key)
  }
  b.onlostpointercapture = () => keys.delete(b.dataset.key)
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
    drawBoard()
    return
  }
  const now = performance.now()
  game.stats.advance((now - previous) / 1000)
  previous = now
  const events = selected < 0 ? null : game.play(selected, i)
  if (!events) {
    selected = i
    drawBoard()
    return
  }
  selected = -1
  let tick = 0,
    index = -1
  busy = true
  puzzle.show(({ draw }, dt) => {
    tick += dt
    const n = reduced.matches ? events.length : Math.floor(tick / 0.35)
    if (n === index) return true
    for (let j = index + 1; j <= Math.min(n, events.length - 1); j++) {
      log.push({ ...events[j], time: 'Move ' + (25 - game.stats.moves), label: j ? 'Cascade' : 'Swap' })
    }
    index = n
    const event = events[n]
    score(log.slice(-3), game.stats.moves, event?.total ?? game.stats.score)
    if (!event) {
      busy = false
      previous = performance.now()
      drawBoard()
      return false
    }
    draw(event)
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
    draw({ time, ...record })
    if (time >= 40) markPlaying(false)
    return playing
  })
}
function verify() {
  const rerun = defense(record.order)
  text('#verified', JSON.stringify(record) === JSON.stringify(rerun) ? '✓ Replay matches' : 'Replay differs')
}
switches('order', (i) => {
  markPlaying(false)
  record = i ? records.train : records.build
  verify()
  timeline()
  replay()
})
verify()
timeline()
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
