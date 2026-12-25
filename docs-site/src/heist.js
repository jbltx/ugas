import {
  batch,
  forecast,
  baseline,
  field,
  initial,
  moves,
  targets,
  firstDifference,
  validPlan,
  ruleset,
} from './simulation.js'
import { version, runtimeVersion } from './rules.js'

const symbols = [
  '<path d="M12 35H81L66 19M88 65H19L34 81" stroke-width="10"/>',
  '<path d="M29 92L50 33L71 92M35 76H65L43 55H57L35 76M39 20Q26 32 39 44M61 20Q74 32 61 44M30 10Q9 32 30 54M70 10Q91 32 70 54"/><circle cx="50" cy="32" r="5" fill="currentColor"/>',
  '<path d="M6 30H60V71H6ZM60 44H80L94 61V71H60Z"/><circle cx="22" cy="75" r="8" fill="#161616"/><circle cx="76" cy="75" r="8" fill="#161616"/><path d="M15 16H68L91 36" stroke="#f32" stroke-dasharray="7 4"/>',
]
const icon = (i) =>
  `<svg viewBox="0 0 100 100" stroke="currentColor" stroke-width="4" fill="none" aria-hidden="true">${symbols[i]}</svg>`
const control = (action, text, style = 'plain', attrs = '') =>
  `<button class="${style}" data-game="${action}" ${attrs}>${text}</button>`
const describe = (p) => `${moves[p.move]} · ${targets[p.target]} · ${p.duration} s · ${p.radius} m`
const views = ['board', 'futures', 'trials']
const driver = (id) => 'Driver ' + String(id).padStart(3, '0')
const outcome = (run) =>
  run.failed === null ? 'Escaped' : targets[run.failed] + ' · ' + run.trace.at(-1).result
const delta = (n) => (n > 0 ? '+' : '') + n + ' pts'
const directions = [
  'Switch the truck’s identity. Most effective at the gate.',
  'Disable a sensor. Long jams can trip its watchdog.',
  'Send a ghost truck. Weaker signal, lower alarm risk.',
]
const route = () => (views.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'board')
export function heist({ modal, read, save, notify, download }) {
  const $ = (s) => document.querySelector(s)
  const game = $('#game')
  let state
  try {
    state = JSON.parse(read(ruleset))
  } catch {}
  let plan = validPlan(state?.plan) ? state.plan : initial
  let pinned = validPlan(state?.pinned) ? state.pinned : null
  let seed = Number.isInteger(state?.seed) && state.seed >= 1 && state.seed <= 100 ? state.seed : 1
  const undo = []
  let result = null,
    timer,
    replay,
    drag
  const persist = () => save(ruleset, JSON.stringify({ plan, pinned, seed }))
  function hint(run) {
    if (run.failed === null) return 'Try the same plan with the next driver.'
    const last = run.trace.at(-1)
    if (run.failed !== plan.target) return 'Try targeting the ' + last.target.toLowerCase() + '.'
    if (last.result === 'Watchdog alarm')
      return 'Try a shorter pulse or a smaller radius to avoid the watchdog.'
    if (!last.range) return 'The field expired before the truck arrived. Try a longer pulse.'
    if (last.distance > last.range) return 'The truck passed outside the field. Try increasing the radius.'
    return 'This sensor saw through the trick. Try a different card.'
  }
  function change(update) {
    undo.push(plan)
    plan = { ...plan, ...update }
    persist()
    render()
  }
  function go(view) {
    if (route() === view) render()
    else location.hash = view
  }
  function inspect(run, reference) {
    modal(
      driver(run.seed),
      `<p>${describe(plan)}</p><h3>${outcome(run)}</h3>
    ${run.trace.map((t) => `<p><b>${t.target} · ${t.result}</b><br>Arrival ${t.arrival} s after trigger · distance ${t.distance} m · active range ${t.range} m</p>`).join('')}
    <p>First difference from ${pinned ? 'pinned plan' : 'baseline'}<br><b>${firstDifference(run, reference)}</b> · ${outcome(reference)}</p>
    <p>${hint(run)}</p>
    <div class="row">${control('take-' + run.seed, 'Take over', 'btn')}${control('replay-' + run.seed, 'Replay', 'link')}</div>`,
    )
  }
  function adjust(label, key, value, unit, min, max) {
    return `<div class="adjust"><label>${label}</label><div class="stepper">${control(key + '-down', '−', '', `aria-label="Decrease ${label}" ${value <= min ? 'disabled' : ''}`)}
    <output>${value} ${unit}</output>${control(key + '-up', '+', '', `aria-label="Increase ${label}" ${value >= max ? 'disabled' : ''}`)}</div></div>`
  }
  function board() {
    const chance = forecast(plan)
    const diff = chance - forecast(pinned)
    return `<section class="board">
      <div class="city" style="--range:${plan.radius}%">
        <div class="truck"><img src="assets/truck.webp" alt="Getaway truck carrying a vault"></div>
        ${targets
          .map(
            (
              name,
              i,
            ) => `<button class="sensor target${i}" data-target="${i}" aria-pressed="${i === plan.target}">
          <span>${name}</span><i></i></button>`,
          )
          .join('')}
        <div class="zone target${plan.target}"></div>
      </div>
      <div class="mission"><h1>Steal the vault.</h1><p>Drag a card onto a sensor or tap both.</p></div>
      <aside class="forecast">
        <div><div class="kicker">Escape forecast</div><strong>${chance}%</strong><small>${delta(diff)} vs ${pinned ? 'pin' : 'baseline'}</small></div>
        ${adjust(moves[plan.move] + ' duration', 'duration', plan.duration, 's', 1, 6)}
        ${adjust('Radius', 'radius', plan.radius, 'm', 15, 65)}
        <div class="risks between">Alarm risk <b>${plan.duration > 4 || plan.radius > 45 ? 'Elevated' : 'Low'}</b></div>
        ${control('trials', 'Test 100 runs', 'btn')}${control('data', 'View rule', 'link')}
      </aside>
      <div class="deck">${moves.map((name, i) => `<button data-card="${i}" class="card" aria-pressed="${plan.move === i}" title="${directions[i]}"><i>✦</i>${icon(i)}<span>${name}</span></button>`).join('')}</div>
      <div class="board-tools"><div class="row">${control('undo', '↶ Undo', 'plain', undo.length ? '' : 'disabled')}${control('reset', 'Reset', 'plain')}</div>
        <small>${directions[plan.move]}</small></div>
      <div class="attempt"><div id="status" role="status">${result || driver(seed) + ' / ' + moves[plan.move]}</div>
        <div class="row">${control('run', result ? 'Replay' : 'Run escape', 'btn paper')}${control('next', 'Next →', 'plain')}</div></div>
    </section>`
  }
  function futures() {
    const scores = moves.map((_, move) => forecast({ ...plan, move }))
    return `<section class="futures"><h1>Pick a future.</h1><p>${targets[plan.target]} · ${plan.duration} s · ${plan.radius} m · 100 forecast runs per move</p>
    <div class="paths">${moves
      .map(
        (
          name,
          i,
        ) => `<button data-game="choose-${i}" aria-pressed="${plan.move === i}"><span style="--place:${i * 50}%"></span>
      <strong>${name}</strong>${scores[i]}% escape<small>${pinned ? delta(scores[i] - forecast(pinned)) + ' vs pin' : directions[i]}</small></button>`,
      )
      .join('')}</div>
    <div class="row center">${control('pin', pinned ? 'Replace pin' : 'Pin comparison', 'link')}${control('board', 'Take control', 'btn')}${control('trials', 'Test 100 runs', 'link')}</div>
    <p class="pinned">${pinned ? 'Pinned · ' + describe(pinned) + ' · ' + forecast(pinned) + '% &nbsp; ' + control('unpin', 'Remove', 'link') : 'Pin a move to compare it with future edits.'}</p></section>`
  }
  function trials() {
    const runs = batch(plan)
    const compare = pinned ? batch(pinned) : baseline
    const changes = runs.runs.filter((r, i) => r.failed !== compare.runs[i].failed)
    return `<section class="trials"><div><div class="kicker">${moves[plan.move]} / 100 seeded drivers</div>
      <h1>${runs.escaped} escaped.</h1><p>Forecast ${forecast(plan)}% &nbsp; · &nbsp; ${pinned ? 'Pinned' : 'Baseline'} ${compare.escaped}%</p>
      <h3>Escapes by duration</h3><div class="histogram">
      ${Array.from({ length: 6 }, (_, i) => {
        const n = batch({ ...plan, duration: i + 1 }).escaped
        return `<button data-game="time-${i + 1}" aria-pressed="${plan.duration === i + 1}"><b>${n}</b><i style="height:${n}%"></i>${i + 1} s</button>`
      }).join('')}</div>
      <h2>${100 - runs.escaped} caught</h2>
      ${targets.map((t, i) => `<div class="between failure">${t}<b>${runs.runs.filter((r) => r.failed === i).length}</b></div>`).join('')}
      <div class="row">${control('board', 'Edit plan', 'btn')}${control('export', 'Download JSON', 'link')}</div>
    </div><div class="evidence"><div class="kicker">${describe(plan)}</div><h2>Inspect a driver.</h2>
    <p>${changes.length} outcomes changed vs ${pinned ? 'the pinned plan' : 'no intervention'}. Select a driver to see where the runs diverge.</p>
    <div class="driver-grid">${runs.runs.map((r, i) => `<button data-game="inspect-${r.seed}" class="${r.failed !== null ? 'caught' : ''} ${r.failed !== compare.runs[i].failed ? 'different' : ''}" aria-label="${driver(r.seed)} ${outcome(r)}" title="${driver(r.seed)} · ${outcome(r)}">${r.failed === null ? '·' : '×'}</button>`).join('')}</div>
    <small>· Escaped &nbsp; × Caught &nbsp; □ Changed outcome</small>
    <div class="row">${control('inspect-' + (runs.runs.find((r) => r.failed !== null)?.seed || 1), 'Inspect first failure →', 'link')}${control('pin', 'Pin this plan', 'link')}</div></div>
    </section>`
  }
  function render() {
    clearTimeout(timer)
    replay?.cancel()
    replay = null
    const view = route()
    document
      .querySelectorAll('.local nav a')
      .forEach((a) => a.classList.toggle('selected', a.hash === '#' + view))
    game.innerHTML = { board, futures, trials }[view]()
    result = null
  }
  function run() {
    if (replay) return
    const attempt = batch(plan, seed, 1).runs[0]
    const length = [0.39, 0.69, 0.91][attempt.failed ?? 2]
    const time = matchMedia('(prefers-reduced-motion: reduce)').matches ? 10 : 3600 * length
    const truck = $('.truck')
    document.querySelectorAll('.sensor').forEach((t, i) => {
      t.classList.remove('alarm', 'clear')
      t.querySelector('span').textContent = targets[i]
    })
    $('.board-tools small').textContent = directions[plan.move]
    $('#status').textContent = driver(seed) + ' · Crossing…'
    replay = truck.animate(
      [
        { left: '4%', top: '46%' },
        { left: length * 100 - 7 + '%', top: 44 + length * 28 + '%' },
      ],
      { duration: time, fill: 'forwards' },
    )
    timer = setTimeout(() => {
      result = outcome(attempt)
      $('#status').innerHTML = control('inspect-' + seed, result + ' →', 'link')
      $('.board-tools small').textContent = hint(attempt)
      attempt.trace.forEach((step, i) => {
        const sensor = document.querySelector('.sensor.target' + i)
        sensor.classList.add(i === attempt.failed ? 'alarm' : 'clear')
        sensor.querySelector('span').textContent = step.result
      })
      $('.attempt [data-game=run]').textContent = 'Replay'
      replay = null
    }, time)
  }
  function help() {
    modal(
      'How to play',
      `<p>Get the vault through the bridge camera and harbor gate. Choose one card and a target. Each sensor triggers the field as the truck approaches. The truck must enter its radius before it expires.</p>
    ${moves.map((m, i) => `<p><b>${m}</b> · ${directions[i]}</p>`).join('')}
    <p>Above 45 m or 4 s, the watchdog can detect a field. Try shorter pulses. Pin a plan in Futures and compare the same drivers in Trials.</p>
    <h3>Where the numbers come from</h3><p>The forecast uses driver seeds 1001–1100. Trials uses 1–100. The local simulation fixes arrival time, distance, detection and alarm rolls for each driver. UGAS controls the field’s active range. The host resolves detection. The truck illustrates checkpoint outcomes.</p><p>These are simulated drivers. Coding model tests live in <a href="benchmarks/" class="link">Benchmarks</a>.</p>`,
    )
  }
  function playCard(move, target) {
    change({ move, target })
    notify(moves[move] + ' → ' + targets[target])
  }
  game.addEventListener('pointerdown', (e) => {
    const card = e.target.closest('[data-card]')
    if (!card || e.button !== 0) return
    card.setPointerCapture(e.pointerId)
    drag = { card, x: e.clientX, y: e.clientY }
  })
  game.addEventListener('pointermove', (e) => {
    if (!drag) return
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (Math.hypot(dx, dy) < 6 && !drag.moved) return
    drag.moved = true
    drag.card.style.transform = `translate(${dx}px,${dy}px) rotate(-8deg)`
    drag.card.style.zIndex = 8
    for (const t of game.querySelectorAll('[data-target]')) {
      const rect = t.getBoundingClientRect()
      const over =
        Math.hypot(e.clientX - rect.left - rect.width / 2, e.clientY - rect.top - rect.height / 2) < 85
      t.classList.toggle('hovered', over)
    }
  })
  game.addEventListener('pointerup', () => {
    if (drag?.moved) {
      const target = $('.hovered')
      if (target) playCard(+drag.card.dataset.card, +target.dataset.target)
      else render()
    }
    drag = null
  })
  game.addEventListener('pointercancel', () => {
    if (drag) render()
    drag = null
  })
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    if (b.hasAttribute('data-card') || b.hasAttribute('data-target')) {
      const card = b.hasAttribute('data-card')
      const key = card ? 'card' : 'target'
      playCard(card ? +b.dataset.card : plan.move, card ? plan.target : +b.dataset.target)
      if (!e.detail) game.querySelector('[data-' + key + '="' + b.dataset[key] + '"]').focus()
      return
    }
    if (!b.dataset.game) return
    const [action, value] = b.dataset.game.split('-')
    const focus = b.dataset.game
    switch (action) {
      case 'undo':
        plan = undo.pop() || plan
        persist()
        render()
        break
      case 'reset':
        seed = 1
        pinned = null
        change(initial)
        break
      case 'duration':
        change({ duration: plan.duration + (value === 'up' ? 1 : -1) })
        break
      case 'radius':
        change({ radius: plan.radius + (value === 'up' ? 5 : -5) })
        break
      case 'time':
        change({ duration: +value })
        break
      case 'run':
        run()
        break
      case 'next':
        seed = (seed % 100) + 1
        persist()
        render()
        break
      case 'choose':
        change({ move: +value })
        break
      case 'unpin':
        pinned = null
        persist()
        render()
        break
      case 'pin':
        pinned = plan
        persist()
        render()
        notify('Comparison pinned')
        break
      case 'help':
        help()
        break
      case 'trials':
      case 'board':
        go(action)
        break
      case 'inspect':
        inspect(batch(plan, +value, 1).runs[0], batch(pinned, +value, 1).runs[0])
        break
      case 'take':
      case 'replay':
        seed = +value
        persist()
        $('#modal').close()
        if (route() === 'board') {
          render()
          if (action === 'replay') run()
        } else {
          if (action === 'replay') window.addEventListener('hashchange', run, { once: true })
          go('board')
        }
        if (action === 'take') notify(driver(seed) + ' ready. Edit the plan and run again.')
        break
      case 'data':
        modal(
          'Field rule',
          `<p>${describe(plan)}</p><pre>${JSON.stringify(field(plan), null, 2)}</pre><p>UGAS overrides Range on the selected sensor. On expiry, Range returns to zero. The host checks the distance when the truck arrives.</p>${control('export', 'Download trials', 'btn')}`,
        )
        break
      case 'export':
        download(
          'heist-trials.json',
          JSON.stringify(
            {
              ruleset,
              spec: version,
              runtime: runtimeVersion,
              plan,
              effect: field(plan),
              pinned,
              comparison: batch(pinned),
              forecast: batch(plan, 1001),
              trials: batch(plan),
            },
            null,
            2,
          ),
        )
        break
    }
    if (!dialogOpen() && !b.isConnected)
      document.querySelector(`[data-game="${focus}"]`)?.focus({ preventScroll: true })
  })
  function dialogOpen() {
    return $('#modal').open
  }
  window.addEventListener('hashchange', render)
  render()
}
