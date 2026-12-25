import { zipSync, strToU8 } from 'fflate'
import { stringify } from 'yaml'
import { modal, download, copy, read, save } from './app.js'
import { runtimeVersion, version } from './rules.js'
import {
  center,
  defaultRule,
  definition,
  benchmark,
  historyLimit,
  historyCsv,
  restoreEdits,
  origins,
  pieces,
  play,
  pulseFiles,
  square,
} from './pulse.js'
import { createArena } from './arena.js'

const $ = (s) => document.querySelector(s)
const all = (s) => [...document.querySelectorAll(s)]
const board = $('#arena')
if (board) mount()

function mount() {
  // Persist inputs only. Scores are always recomputed by the installed runtime.
  const storeKey = `pulse-board-v1-${runtimeVersion}-${version}`
  const original = { id: 0, rule: defaultRule, result: benchmark(defaultRule) }
  let edits = []
  try {
    edits = restoreEdits(read(storeKey)).map((edit) => ({ ...edit, result: benchmark(edit.rule) }))
  } catch {
    /* Ignore unreadable local data. */
  }
  let selected = original,
    comparison = edits.at(-1)
  let rule = { ...defaultRule },
    origin = center
  let shot,
    started = null,
    adviceAction,
    seen = false
  const name = (run) => (run.id === 0 ? 'Original' : 'Edit ' + run.id)
  const runs = () => [original, ...edits]
  const meter = (value) =>
    `<span class="meter-value"><i style="--share:${(100 * value) / origins.length}%"></i>${value}</span>`
  function renderHistory() {
    const { friendly, clean, redHits } = selected.result
    const current = $('[data-pulse=edited]')
    current.hidden = !comparison
    if (comparison) current.textContent = name(comparison)
    current.setAttribute('aria-pressed', selected !== original)
    $('[data-pulse=original]').setAttribute('aria-pressed', selected === original)
    $('#impact').textContent =
      selected === original
        ? friendly + '/49 hit white'
        : `${original.result.friendly} → ${friendly} hit white`
    const total = original.result.redHits
    const trend =
      redHits === total
        ? `Total red hits held steady at ${total}.`
        : `Total red hits ${redHits > total ? 'rose' : 'fell'} from ${total} to ${redHits}.`
    $('#explain').textContent =
      selected === original
        ? `The original pulse hits white from ${friendly} squares. Try Red only, then widen the radius to change how many shots clear the board.`
        : `Shots hitting white went from ${original.result.friendly} to ${friendly}. Clean shots went from ${original.result.clean} to ${clean}. ${trend}`
    $('#run-list').innerHTML = runs()
      .map(
        (run) =>
          `<button class="run-row" data-run="${run.id}" aria-pressed="${selected === run}" aria-label="Replay ${name(run)}, radius ${run.rule.radius}, ${run.rule.redOnly ? 'red only' : 'all targets'}, ${run.result.friendly} hit white, ${run.result.clean} clean">
        <span>${name(run)}<small>${run.rule.redOnly ? 'Red only' : 'All'} · ${run.rule.radius.toFixed(1)}</small></span>
        ${meter(run.result.friendly)}${meter(run.result.clean)}
      </button>`,
      )
      .join('')
    const list = $('#run-list')
    const active = list.querySelector('[aria-pressed=true]')
    list.scrollTop = active.offsetTop - list.clientHeight + active.offsetHeight
  }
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
    if (!visible || !shot) return
    const age = started === null ? null : reduce.matches ? 2 : Math.max(0, now - started) / 1580
    const action = age !== null && age < 2
    if (!action && age !== null && finished && !needsFrame) return
    finished = age !== null && !action
    if (!needsFrame && !action && (!running || reduce.matches || now - previous < 40)) return
    if (running && !reduce.matches) ambient += Math.min(0.05, (now - previous) / 1000)
    previous = now
    needsFrame = false
    arena.draw({ origin, rule, hits: shot.ids, age, time: ambient })
  }
  function update(fire = false) {
    shot = play(rule, origin)
    seen = seen || fire
    finished = false
    started = fire ? performance.now() : null
    needsFrame = true
    const key = square(origin)
    $('#cast span').textContent = fire ? 'Replay' : 'Fire pulse'
    $('#progress').textContent = 'Aim ' + key
    board.setAttribute(
      'aria-label',
      `Aiming at ${key}. ${shot.red} red and ${shot.white} white in range. Arrow keys to aim, Enter to fire.`,
    )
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
        : 'Knock out every red piece. Spare white.'
      advice.hidden = true
    } else if (shot.white) {
      $('#objective').textContent = shot.ids.includes('white-1')
        ? 'Your king went flying too.'
        : `${shot.white} white ${shot.white === 1 ? 'piece' : 'pieces'} hit.`
      advice.textContent = 'Try Red only →'
      adviceAction = () => change({ redOnly: true })
    } else if (shot.missed) {
      $('#objective').textContent =
        `${shot.missed} red ${shot.missed === 1 ? 'piece' : 'pieces'} out of reach.`
      if (rule.radius < 4) {
        advice.textContent = 'Widen pulse →'
        adviceAction = () => change({ radius: rule.radius + 0.5 })
      } else {
        advice.textContent = 'Aim at center →'
        adviceAction = () => replay(selected, center)
      }
    } else {
      $('#objective').textContent = `All five reds cleared. White safe.`
      advice.textContent = 'Compare shots →'
      adviceAction = trials
    }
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
    const next = { ...rule, ...fields }
    if (next.radius === selected.rule.radius && next.redOnly === selected.rule.redOnly) {
      renderHistory()
      update(true)
      return
    }
    const run = { id: (edits.at(-1)?.id ?? 0) + 1, time: Date.now(), rule: next, result: benchmark(next) }
    edits = [...edits, run].slice(-historyLimit)
    save(storeKey, JSON.stringify(edits.map(({ id, time, rule }) => ({ id, time, rule }))))
    replay(run, origin, false)
  }
  function replay(run, point, jump = false) {
    selected = run
    if (run !== original) comparison = run
    rule = { ...run.rule }
    origin = point
    if ($('#modal').open) $('#modal').close()
    if (jump) {
      $('#pulse').scrollIntoView({ block: 'center' })
      board.focus({ preventScroll: true })
    }
    renderHistory()
    update(true)
  }
  function inspect() {
    modal(
      'Inside the pulse',
      `<p>UGAS checks distance and tags at ${square(origin)}. It marks ${shot.ids.length} of 10 pieces. The board knocks off each marked piece.</p>
      <pre id="full-rule"></pre>
      <p>The mark lasts until the game resets. Every shot starts from the original layout.</p>
      <div class="row"><button class="btn" data-pulse="toggle">${rule.redOnly ? 'Allow all targets' : 'Require Color.Red'}</button>
      <button class="link" data-pulse="copy">Copy YAML</button><button class="link" data-pulse="pack">Download test</button></div>`,
    )
    code($('#full-rule'), true)
  }
  function trials() {
    const versions = comparison ? [original, comparison] : [original]
    const point = origins.findIndex((pos) => square(pos) === square(origin))
    modal(
      'Replay a shot',
      `<p>Choose any square to replay it on the board. Each map uses the same 49 aim points.</p>
       <div class="trial-maps">${versions
         .map((run) => {
           const aim = run.result.shots[point]
           return `<div><b>${name(run)} · ${run.result.clean}/49 clean</b>
          <small>${run.rule.redOnly ? 'Red only' : 'All'} · Radius ${run.rule.radius.toFixed(1)}</small>
          <div class="trial-map">${run.result.shots
            .map((s, j) => {
              const label = `${name(run)} ${square(origins[j])} · ${s.red} red, ${s.white} white`
              return `<button data-aim="${j}" data-run="${run.id}" aria-label="${label}" title="${label}" aria-current="${j === point}" class="${s.pass ? 'clean' : s.white ? 'wild' : ''}">${s.pass ? '✓' : s.white ? '×' : '·'}</button>`
            })
            .join('')}</div><p>${square(origin)} · ${aim.red} red, ${aim.white} white</p></div>`
         })
         .join('')}</div>
       <p>✓ Clean &nbsp; × White hit &nbsp; · Red missed</p>
       <div class="row"><button class="btn" data-pulse="pack">Download ${name(selected).toLowerCase()}</button><button class="link" data-pulse="brief">Copy agent brief</button></div>`,
    )
  }
  const actions = {
    fire: () => update(true),
    inspect,
    sweep: trials,
    original: () => replay(original, origin),
    edited: () => replay(comparison, origin),
    csv: () => download('pulse-history.csv', historyCsv(runs()), 'text/csv'),
    reset: () => {
      selected = original
      rule = { ...defaultRule }
      origin = center
      seen = false
      renderHistory()
      update()
    },
    toggle: () => {
      const fromModal = $('#modal').open
      change({ redOnly: !rule.redOnly })
      if (fromModal) board.focus()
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
    if (d.filterRed) change({ redOnly: d.filterRed === 'yes' })
    if (d.run !== undefined)
      replay(
        runs().find((run) => run.id === +d.run),
        origins[d.aim] ?? origin,
        true,
      )
  })
  $('#advice').onclick = () => adviceAction?.()
  $('#range').oninput = (e) => {
    rule.radius = +e.target.value
    if (rule.radius === selected.rule.radius) renderHistory()
    else $('#impact').textContent = 'Preview'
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
  renderHistory()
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
    draw({ origin, rule, hits, age }) {
      const stamp = [...origin, rule.radius, rule.redOnly, age !== null && age > 0.2].join()
      if (last === stamp) return
      last = stamp
      const marks = { pawn: '♟', king: '♚', bishop: '♝', rook: '♜', queen: '♛' }
      map.innerHTML =
        `<div class="map-radius" style="left:${cell(origin[0])}%;top:${cell(origin[1])}%;width:${(rule.radius * 200) / 7}%"></div>` +
        pieces
          .map(
            ({ id, kind, anchor, color }) =>
              `<span style="left:${cell(anchor[0])}%;top:${cell(anchor[2])}%" class="${color} ${hits.includes(id) ? (age > 0.2 ? 'gone' : 'marked') : ''}">${marks[kind]}</span>`,
          )
          .join('')
    },
  }
}
