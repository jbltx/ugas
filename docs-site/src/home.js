import { zipSync, strToU8 } from 'fflate'
import { stringify } from 'yaml'
import { modal, download, copy } from './app.js'
import {
  center,
  defaultRule,
  definition,
  games,
  origins,
  pieces,
  play,
  pulseFiles,
  square,
  sweep,
} from './pulse.js'
import { createArena } from './arena.js'

const $ = (s) => document.querySelector(s)
const all = (s) => [...document.querySelectorAll(s)]
const board = $('#arena')
if (board) mount()

function mount() {
  let rule = { ...defaultRule },
    current = 0,
    origin = center
  let shots,
    started = null,
    adviceAction,
    seen = false
  let running = true,
    visible = true,
    needsFrame = true,
    ambient = 0
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const canvas = board.querySelector('canvas')
  let arena
  try {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true })
    if (gl && gl.getParameter) arena = createArena(canvas, gl)
  } catch (error) {
    console.warn('3D unavailable, using the tactical view.', error)
  }
  if (!arena) arena = topDown()
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    arena = topDown()
    needsFrame = true
  })

  const resize = () => {
    const scale = Math.min(devicePixelRatio || 1, 2, 1570 / Math.max(board.clientWidth, 1))
    arena.resize(
      Math.max(1, Math.round(board.clientWidth * scale)),
      Math.max(1, Math.round(board.clientHeight * scale)),
    )
    needsFrame = true
  }
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(board)
  else window.addEventListener('resize', resize)
  resize()
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    needsFrame = true
  }).observe(board)
  let previous = 0,
    finished = false
  function frame(now) {
    requestAnimationFrame(frame)
    if (!visible || !shots) return
    const age = started === null ? null : reduce.matches ? 2 : Math.max(0, now - started) / 1580
    const action = age !== null && age < 2
    if (!action && age !== null && finished && !needsFrame && games[current].name !== 'Orbit') return
    finished = age !== null && !action
    if (!needsFrame && !action && (!running || reduce.matches || now - previous < 40)) return
    if (running && !reduce.matches) ambient += Math.min(0.05, (now - previous) / 1000)
    previous = now
    needsFrame = false
    arena.draw({ game: games[current], origin, rule, hits: shots[current].ids, age, time: ambient })
  }
  function update(fire = false) {
    shots = games.map((game) => play(game, rule, origin))
    seen = seen || fire
    finished = false
    started = fire ? performance.now() : null
    needsFrame = true
    const game = games[current],
      shot = shots[current],
      passes = shots.filter((s) => s.pass).length
    const key = square(origin)
    $('#cast span').textContent = fire ? 'Replay' : 'Fire pulse'
    $('#progress').textContent = seen ? `${passes}/3 clear` : '1 rule · 3 games'
    board.setAttribute(
      'aria-label',
      `${game.name}, aiming at ${key}. ${shot.red} red and ${shot.white} white in range. Arrow keys to aim, Enter to fire.`,
    )
    all('[data-world]').forEach((el, i) => {
      el.setAttribute('aria-pressed', i === current)
      el.querySelector('span').textContent = seen && shots[i].pass ? '✓' : ''
    })
    all('[data-filter-red]').forEach((el) =>
      el.setAttribute('aria-pressed', (el.dataset.filterRed === 'yes') === rule.redOnly),
    )
    $('#range').value = rule.radius
    $('#range').style.setProperty('--fill', ((rule.radius - 1) / 3) * 100 + '%')
    $('#reach').textContent = rule.radius.toFixed(1)
    const advice = $('#advice')
    advice.hidden = false
    if (!fire) {
      $('#objective').textContent = seen
        ? `${key} · ${shot.red} red and ${shot.white} white will move.`
        : `${game.verb} all red ${game.noun}. Spare white.`
      advice.hidden = true
    } else if (shot.white) {
      $('#objective').textContent =
        current === 0 && shot.ids.includes('white-1')
          ? 'Your king went flying too.'
          : `${shot.white} white ${shot.white === 1 ? 'object' : 'objects'} ${game.past} too.`
      advice.textContent = 'Try Red only →'
      adviceAction = () => change({ redOnly: true })
    } else if (shot.missed) {
      $('#objective').textContent =
        `${shot.missed} red ${shot.missed === 1 ? 'target' : 'targets'} out of reach.`
      if (rule.radius < 4) {
        advice.textContent = 'Widen pulse →'
        adviceAction = () => change({ radius: rule.radius + 0.5 })
      } else {
        advice.textContent = 'Aim at center →'
        adviceAction = () => {
          origin = center
          update(true)
        }
      }
    } else if (passes < 3) {
      const next = shots.findIndex((s) => !s.pass)
      $('#objective').textContent = `All ${shot.red} reds ${game.past}. White safe.`
      advice.textContent = `Try ${games[next].name} →`
      adviceAction = () => switchWorld(next)
    } else {
      $('#objective').textContent = 'One rule cleared all three games.'
      advice.textContent = 'See the proof →'
      adviceAction = trials
    }
    $('#report-title').textContent = `${fire ? 'Results' : 'Prediction'} at ${key} · ${passes} of 3 clear`
    $('#game-summary').innerHTML = games
      .map(
        (g, i) => `<button data-jump="${i}">
      <strong>${g.name} →</strong><span>${shots[i].red}/5 red · ${shots[i].white} white</span>
      <small>${g.reaction}</small></button>`,
      )
      .join('')
    $('#explain').textContent = rule.redOnly
      ? 'Color.Red is required in every game. White objects stay put, even inside the ring.'
      : 'The tag list is empty. Everything in range gets marked, including white objects.'
    $('[data-pulse=toggle]').textContent = rule.redOnly ? 'Remove Color.Red' : 'Require Color.Red'
    code($('#live-rule'), false)
  }
  function code(el, full) {
    const data = definition(rule)
    if (!full) delete data.$schema
    el.replaceChildren()
    const lines = stringify(data, { collectionStyle: 'block' }).trim().split('\n')
    for (const line of lines) {
      const row = document.createElement(/radius:|requireTags:|Color.Red/.test(line) ? 'mark' : 'span')
      row.textContent = line + '\n'
      el.append(row)
    }
  }
  function change(fields) {
    Object.assign(rule, fields)
    update(true)
  }
  function switchWorld(i) {
    current = i
    update(true)
  }
  function jump(i, point) {
    if ($('#modal').open) $('#modal').close()
    current = i
    origin = point
    $('#pulse').scrollIntoView({ block: 'center' })
    board.focus({ preventScroll: true })
    update(true)
  }
  function inspect() {
    modal(
      'Inside the pulse',
      `<p>UGAS checks distance and tags at ${square(origin)}. It marks ${shots[current].ids.length} of 10 objects. ${games[current].reaction}</p>
      <pre id="full-rule"></pre>
      <p>The mark lasts until the game resets. Every shot starts from the original layout.</p>
      <div class="row"><button class="btn" data-pulse="toggle">${rule.redOnly ? 'Allow all targets' : 'Require Color.Red'}</button>
      <button class="link" data-pulse="copy">Copy YAML</button><button class="link" data-pulse="pack">Download test</button></div>`,
    )
    code($('#full-rule'), true)
  }
  function trials() {
    const runs = sweep(rule)
    const passes = runs.flat().filter((r) => r.pass).length
    modal(
      `${passes} clean shots out of 147`,
      `<p>49 aim points per game, tested locally with the UGAS runtime. A clean shot marks all five red objects and no white ones.</p>
    <div class="trial-maps">${runs
      .map(
        (group, i) =>
          `<div><b>${games[i].name} · ${group.filter((s) => s.pass).length}/49</b><div class="trial-map">${group
            .map((s, j) => {
              const label = `${games[i].name} ${square(origins[j])} · ${s.red} red, ${s.white} white`
              return `<button data-aim="${j}" data-layout="${i}" aria-label="${label}" title="${label}" class="${s.pass ? 'clean' : s.white ? 'wild' : ''}">${s.pass ? '✓' : s.white ? '×' : '·'}</button>`
            })
            .join('')}</div></div>`,
      )
      .join('')}</div>
    <p>✓ Clean &nbsp; × White hit &nbsp; · Red missed</p>
    <p>Select a square to replay it. ${!rule.redOnly ? 'Try requiring Color.Red to protect white objects.' : 'Try changing the radius and testing again.'}</p>
    <div class="row"><button class="btn" data-pulse="pack">Download playtest</button><button class="link" data-pulse="brief">Copy agent brief</button></div>`,
    )
  }
  const actions = {
    fire: () => update(true),
    inspect,
    sweep: trials,
    reset: () => {
      rule = { ...defaultRule }
      origin = center
      seen = false
      update()
    },
    toggle: () => {
      if ($('#modal').open) $('#modal').close()
      change({ redOnly: !rule.redOnly })
    },
    motion: () => {
      running = !running
      const el = $('[data-pulse=motion]')
      el.classList.toggle('stopped', !running)
      el.setAttribute('aria-label', running ? 'Pause ambient motion' : 'Resume ambient motion')
    },
    copy: () => copy(stringify(definition(rule)), 'Pulse YAML copied'),
    brief: () =>
      copy(
        pulseFiles(rule, origin)['README.md'] +
          '\n\nCurrent entities/pulse.yaml\n\n' +
          stringify(definition(rule)) +
          '\nAttach the downloaded playtest folder.',
        'Brief copied',
      ),
    pack: () => {
      const files = pulseFiles(rule, origin)
      download(
        'ugas-pulse.zip',
        zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))),
        'application/zip',
      )
    },
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const d = b.dataset
    if (d.pulse) actions[d.pulse]()
    if (d.world !== undefined) switchWorld(+d.world)
    if (d.filterRed) change({ redOnly: d.filterRed === 'yes' })
    if (d.jump !== undefined) jump(+d.jump, origin)
    if (d.aim !== undefined) jump(+d.layout, origins[+d.aim])
  })
  $('#advice').onclick = () => adviceAction?.()
  $('#range').oninput = (e) => {
    rule.radius = +e.target.value
    update()
  }
  $('#range').onchange = (e) => change({ radius: +e.target.value })
  function aim(e) {
    const r = board.getBoundingClientRect()
    const point = arena.pick((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)
    if (point && (started !== null || point[0] !== origin[0] || point[1] !== origin[1])) {
      origin = point
      update()
    }
    return !!point
  }
  let dragging = false
  board.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return
    board.setPointerCapture(e.pointerId)
    dragging = aim(e)
  }
  board.onpointermove = (e) => {
    if (dragging && e.isPrimary) aim(e)
  }
  board.onpointerup = (e) => {
    if (dragging && e.isPrimary) {
      dragging = false
      update(true)
    }
  }
  board.onpointercancel = () => {
    dragging = false
  }
  board.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      update(true)
      return
    }
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
    if (!direction) return
    e.preventDefault()
    origin = origin.map((n, i) => Math.min(3, Math.max(-3, n + direction[i])))
    update()
  }
  update()
  requestAnimationFrame(frame)
}

// A playable overhead map for browsers without WebGL2. It consumes the same
// marked IDs and accepts the same aim points as the perspective view.
function topDown() {
  board.querySelector('canvas').hidden = true
  const map = document.createElement('div')
  map.className = 'overhead'
  board.append(map)
  const cell = (n) => ((n + 3.5) * 100) / 7
  let last
  return {
    resize() {},
    pick(x, y) {
      const rect = board.getBoundingClientRect(),
        box = map.getBoundingClientRect()
      const point = [
        (x * rect.width + rect.left - box.left) / box.width,
        (y * rect.height + rect.top - box.top) / box.height,
      ]
      return point.every((v) => v >= 0 && v < 1) ? point.map((n) => Math.floor(n * 7) - 3) : null
    },
    draw({ game, origin, rule, hits, age }) {
      const stamp = [game.name, ...origin, rule.radius, rule.redOnly, age !== null && age > 0.2].join()
      if (last === stamp) return
      last = stamp
      const marks = { pawn: '♟', king: '♚', bishop: '♝', rook: '♜', queen: '♛', Freight: '▣', Orbit: '▲' }
      map.innerHTML =
        `<div class="map-radius" style="left:${cell(origin[0])}%;top:${cell(origin[1])}%;width:${(rule.radius * 200) / 7}%"></div>` +
        pieces(game)
          .map(
            ({ id, kind, anchor, color }) =>
              `<span style="left:${cell(anchor[0])}%;top:${cell(anchor[2])}%" class="${color} ${hits.includes(id) ? (age > 0.2 ? 'gone' : 'marked') : ''}">${marks[kind]}</span>`,
          )
          .join('')
    },
  }
}
