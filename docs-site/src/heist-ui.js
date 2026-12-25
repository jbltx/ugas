import {
  chapters,
  moves,
  road,
  edit,
  routeCode,
  simulate,
  initial,
  heatCost,
  heatLimit,
  exposure,
  field,
  firstDifference,
} from './simulation.js'
import { codes, ending, endings, epilogue } from './casebook.js'

const icons = document.querySelector('#heist-icons').content
const icon = (name) => icons.querySelector('.lucide-' + name).outerHTML
const symbol = ['shuffle', 'radio-tower', 'truck']
const money = (n) => '$' + n.toLocaleString('en-US')
const short = (n) => '$' + n / 1000 + 'k'
const num = (n) => String(n).padStart(2, '0')
const driver = (n) => 'Driver ' + String(n).padStart(3, '0')
const letter = (i) => (i ? 'B' : 'A')
const delta = (n) => (n > 0 ? '+' : '') + n + ' pts'
const title = (text) => `<h1>${text}<em>.</em></h1>`
const button = (id, label, style = 'h-link', attrs = '') =>
  `<button class="${style}" data-game="${id}" ${attrs}>${label}</button>`
const tool = (action, name, text, attrs = '') =>
  button(action, icon(name), 'h-tool', `aria-label="${text}" title="${text}" ${attrs}`)
const primary = (action, label) => button(action, label + icon('arrow-right'), 'h-primary')
const movesText = ['Switch the truck’s identity.', 'Black out the signal.', 'Send a ghost truck ahead.']
const summary = (run) => (run.take ? 'Escaped · ' + money(run.take) : 'Caught · ' + run.trace.at(-1).target)
const describe = (plan) => plan.map((l, i) => road(plan, i).name + ' / ' + moves[l.move]).join(' → ')
const traceLine = (t) => (t.spotted ? 'Spotted · +' + t.added + ' heat' : 'Clear · +' + money(t.gain))
const forecastLabel = 'All three legs · 100 drivers'
function tune(key, label, leg, unit, min, max) {
  return `<div class="adjust"><span>${label}</span>
    ${button(key + '-down', '−', '', `aria-label="Decrease ${label}" ${leg[key] <= min ? 'disabled' : ''}`)}
    <output>${leg[key]}${unit}</output>
    ${button(key + '-up', '+', '', `aria-label="Increase ${label}" ${leg[key] >= max ? 'disabled' : ''}`)}</div>`
}
function deck({ plan, leg: i }, score, manual) {
  const l = plan[i],
    target = road(plan, i)
  return `<div class="plan-section">
    <div class="panel-heading"><h2>Choose a route</h2>${button('futures', icon('git-fork') + ' Futures')}</div>
    <div class="roads">${chapters[i].roads
      .map((r, j) =>
        button(
          'road-' + j,
          `<b>${letter(j)}</b><span>${r.name}<small>${r.risk}% base risk · +${heatCost({ route: j })} heat if seen</small></span><strong>+${short(r.take)}</strong>`,
          'road',
          `aria-pressed="${l.route === j}"`,
        ),
      )
      .join('')}</div>
    </div>
    <div class="plan-section">
    <div class="panel-heading"><h2>Pick a move</h2>${button('data', icon('file-code') + ' UGAS')}</div>
    <div class="tactics">${moves.map((name, j) => button('move-' + j, `<span style="--pos:${j * 50}%"></span>${icon(symbol[j])}${name}`, 'tactic', `aria-pressed="${l.move === j}"`)).join('')}</div>
    <p class="tip">${movesText[l.move]} <b>${field(l, i).modifiers[1].magnitude} cover${target.best === l.move ? ' · Best fit' : ''}</b></p>
    </div>
    <div class="plan-section field-settings">
      ${tune('duration', 'Duration', l, ' s', 1, 6)}
      ${tune('radius', 'Radius', l, ' m', 15, 65)}
      <div class="timing">${icon('timer')}<span>${manual ? 'Final second · +20 cover' : l.trigger === 60 ? 'No cast recorded' : 'Cast at ' + (l.trigger / 10).toFixed(1) + ' s'}</span>
      <div class="mode-switch">${['Auto', 'Manual'].map((name, j) => button(name.toLowerCase(), name, 'h-switch', `aria-pressed="${manual === !!j}"`)).join('')}</div></div>
      ${exposure(l) ? `<p class="risk">Wide or long field · +${exposure(l)} risk while active</p>` : ''}
    </div>
    <div class="h-actions plan-actions">
      <div class="forecast-score"><span>Escape forecast <small>${manual ? 'Using the saved cast time' : forecastLabel}</small></span><strong>${score}%</strong></div>
      ${primary('drive', 'Drive to ' + target.name)}
    </div>`
}
function transport({ plan, leg, seed }, phase, manual, paused, speed, end) {
  const replay = phase === 'replay',
    l = plan[leg]
  return `<div class="plan-section">
    <div class="panel-heading"><h2>${replay ? 'Replay' : 'On the road'}</h2><b class="h-label">${driver(seed)}</b></div>
    <div class="live-road">${icon(symbol[l.move])}<div><strong>${road(plan, leg).name}</strong><small>${moves[l.move]} · ${l.duration} s · ${l.radius} m</small></div></div>
    <div class="clock-line"><span id="time-now"></span><span>${end.toFixed(1)} s</span></div>
    <input type="range" min="0" step=".01" value="0" max="${end}" id="timeline" aria-label="Playback time" ${replay ? '' : 'disabled'}>
    <div class="transport">
      ${tool('pause', paused ? 'play' : 'pause', paused ? 'Resume' : 'Pause')}
      ${button('speed', speed + '×', 'h-tool', 'aria-label="Change playback speed"')}
      ${tool('skip', 'skip-forward', replay ? 'Jump to end' : 'Finish leg')}
      ${button('stop', replay ? 'Close replay' : 'Retry leg')}
    </div>
    </div>
    <div class="plan-section instruments">
      <div class="panel-heading"><h2>UGAS live</h2>${button('data', icon('file-code') + ' Inspect')}</div>
      <div id="readout"></div>
      <p id="signal"></p>
    </div>
    <div class="h-actions">${
      replay
        ? button('fork-' + leg, icon('git-fork') + ' Branch from leg ' + (leg + 1), 'h-primary')
        : manual
          ? `<div id="cast-hint">Wait for the last second to earn +20 cover</div>${button('cast', icon('zap') + ' Deploy ' + moves[l.move], 'h-primary')}`
          : `<p class="tip">${l.trigger === 60 ? 'Replaying a missed cast' : 'Auto trigger at ' + (l.trigger / 10).toFixed(1) + ' s'} · Space to pause</p>`
    }</div>`
}
function debrief({ plan, seed }, result) {
  return `<div class="plan-section">
    <div class="h-label">${driver(seed)} / ${routeCode(plan)}</div>
    <h2 class="payout">${result.take ? money(result.take) : 'Vault lost'}</h2>
    <p class="tip">${result.take ? epilogue(plan) : 'Heat hit the limit. Rewind a leg and try another route.'}</p>
    <div class="trace-rows">${result.trace
      .map((t, i) =>
        button(
          'fork-' + i,
          `<b>${num(i + 1)}</b><span>${t.target}<small>${traceLine(t)} · ${t.focus ? 'Perfect timing' : t.reason}</small></span>${icon('git-fork')}`,
          'road',
          `title="Branch from leg ${i + 1}"`,
        ),
      )
      .join('')}</div>
    ${button('inspect-' + seed, 'Inspect outcome ' + icon('arrow-right'))}
    </div>
    <div class="h-actions">
    <div class="panel-heading">${button('replay-' + seed, icon('play') + ' Watch replay')}${button('casebook', icon('book-open') + ' Casebook')}</div>
    ${primary('next', 'Next driver')}
    </div>`
}
export function board({
  current,
  phase,
  manual,
  score,
  paused,
  speed,
  end,
  result,
  mode,
  sound,
  motion,
  webgl,
}) {
  const { seed, plan, leg: i } = current
  const chapter = chapters[i],
    l = plan[i]
  const planning = phase === 'plan',
    done = phase === 'report'
  const previous = result.trace[i - 1]
  const heading = done
    ? result.take
      ? ending(plan)
      : 'Caught'
    : planning
      ? chapter.title
      : road(plan, i).name
  return `<div class="play-view">
    <section class="stage" aria-label="Harbor viewer">
      <div class="slate">
        <div class="h-label"><i></i>${done ? 'After the heist' : `Leg ${num(i + 1)} / 03 &nbsp; — &nbsp; ${chapter.district}`}</div>
        ${title(heading)}
        ${planning ? `<p class="last-result" role="status">${previous ? `<span>${previous.target} · </span>${traceLine(previous)}` : 'Escape before the heat meter fills.'}</p>` : ''}
      </div>
      <div class="camera-tools">
        ${webgl ? tool('camera', mode === 'map' ? 'map' : 'camera', 'Switch camera · ' + mode) : ''}
        ${tool('sound', sound ? 'volume-2' : 'volume-x', sound ? 'Mute sound' : 'Enable sound')}
        ${tool('motion', motion ? 'pause' : 'play', motion ? 'Pause ambient motion' : 'Resume ambient motion')}
      </div>
      ${planning ? chapter.roads.map((r, j) => button('road-' + j, `<b>${letter(j)}</b> ${r.name}`, 'map-pin', `data-marker="${j}" aria-pressed="${l.route === j}"`)).join('') : ''}
      <div id="checkpoint" role="status" hidden></div><div class="hud">
        <div class="driver-bar">${button('driver', driver(seed) + icon('chevron-right'), 'h-link', planning || done ? '' : 'disabled')}
        ${planning && i ? button('fork-' + (i - 1), icon('rewind') + ' Rewind') : ''}</div>
        <div class="hud-meters">
          <div><div class="h-label">Vault</div><b id="loot"></b></div>
          <div><div class="h-label">Heat <span id="heat-count"></span></div><div class="heat-meter">${'<i></i>'.repeat(heatLimit)}</div></div>
        </div>
        <div class="route-track">${plan.map((item, j) => `<span class="${j === i ? 'current' : j < i ? 'past' : ''}"><b>${num(j + 1)}</b>${road(plan, j).name}</span>`).join('')}</div>
      </div>
    </section>
    <aside class="h-panel">${planning ? deck(current, score, manual) : done ? debrief(current, result) : transport(current, phase, manual, paused, speed, end)}</aside></div>`
}
function metaHeading(label, heading, text, actions) {
  return `<div class="meta-heading"><div><div class="h-label"><i></i>${label}</div>${title(heading)}<p>${text}</p></div><div class="meta-actions">${actions}</div></div>`
}
const tabs = (plan, i) =>
  `<div class="leg-tabs">${plan.map((l, j) => button('leg-' + j, `<span>${num(j + 1)}</span> ${road(plan, j).name}`, '', `aria-pressed="${i === j}"`)).join('')}</div>`
function pinRow(pin) {
  return `<div class="pin-row"><span>${icon('pin')} ${pin ? 'Pinned · ' + describe(pin) : 'Comparing against the starting plan'}</span>
  ${pin ? button('unpin', 'Clear pin') : ''}${button('pin', pin ? 'Replace pin' : 'Pin current plan')}</div>`
}
export function futures({ plan, pin }, i, stats) {
  const compare = stats(pin || initial, 1001)
  const l = plan[i]
  return `<section class="case-page">
    ${metaHeading('Futures / 100 forecast drivers', 'Pick a future', 'Change one decision. Each forecast plays the whole route with the same drivers.', button('trials', icon('chart-no-axes-column') + ' Trials') + primary('board', 'Take the wheel'))}
    ${tabs(plan, i)}
    <div class="future-list">${chapters[i].roads
      .map(
        (
          r,
          route,
        ) => `<section><div class="panel-heading"><h2>${letter(route)} / ${r.name}</h2><b>+${short(r.take)}</b></div><p>${r.story}</p>
      ${moves
        .map((move, j) => {
          const score = stats(edit(plan, i, { move: j, route }), 1001)
          return button(
            'choice-' + (route * 3 + j),
            `${icon(symbol[j])}<div><b>${move}</b><small>${money(score.average)} avg. take</small></div>
          <div class="odds"><b>${score.escaped}%</b><small>${delta(score.escaped - compare.escaped)}</small></div>
          <span style="width:${score.escaped}%"></span>`,
            'future',
            `aria-pressed="${l.route === route && l.move === j}"`,
          )
        })
        .join('')}</section>`,
      )
      .join('')}</div>
    <p class="tip">Escape rate and average take cover all three legs. Caught drivers earn $0. Leg ${i + 1} uses ${l.duration} s, ${l.radius} m and a ${(l.trigger / 10).toFixed(1)} s trigger.</p>
    ${pinRow(pin)}
  </section>`
}
export function trials({ plan, pin }, i, stats) {
  const score = stats(plan),
    compare = stats(pin || initial)
  const changed = score.runs.filter((r, j) => r.failed !== compare.runs[j].failed)
  const first = score.runs.find((r) => r.failed !== null)
  return `<section class="case-page">
  ${metaHeading('Trials / Drivers 001–100', score.escaped + ' escaped', `${delta(score.escaped - compare.escaped)} vs ${pin ? 'pinned' : 'starting'} plan · ${stats(plan, 1001).escaped}% forecast · ${score.clean} clean · ${money(score.average)} average take`, button('export', icon('download') + ' JSON') + primary('board', 'Edit plan'))}
  ${tabs(plan, i)}
  <div class="trial-layout">
    <section><h2>Escapes by duration</h2><p>${road(plan, i).name} · ${moves[plan[i].move]} · ${plan[i].radius} m</p>
    <div class="histogram">${Array.from({ length: 6 }, (_, j) => {
      const n = stats(edit(plan, i, { duration: j + 1 })).escaped
      return button(
        'time-' + (j + 1),
        `<b>${n}</b><i style="height:${n}%"></i>${j + 1} s`,
        '',
        `aria-pressed="${plan[i].duration === j + 1}"`,
      )
    }).join('')}</div>
    <h3>${100 - score.escaped} caught</h3>
    ${plan.map((_, j) => `<div class="failure">${road(plan, j).name}<b>${score.runs.filter((r) => r.failed === j).length}</b></div>`).join('')}</section>
    <section><h2>Inspect a driver</h2><p>${changed.length} outcomes changed. Select any run to replay or branch.</p>
    <div class="driver-grid">${score.runs
      .map((r, j) =>
        button(
          'inspect-' + r.seed,
          r.take ? '·' : '×',
          (r.take ? '' : 'caught ') + (r.failed !== compare.runs[j].failed ? 'different' : ''),
          `title="${driver(r.seed)} · ${summary(r)}" aria-label="${driver(r.seed)} · ${summary(r)}"`,
        ),
      )
      .join('')}</div>
    <small>· Escaped &nbsp; × Caught &nbsp; □ Changed outcome</small>
    ${first ? button('inspect-' + first.seed, 'Inspect first failure ' + icon('arrow-right')) : ''}</section>
  </div>${pinRow(pin)}</section>`
}
export function casebook({ history, best, plays, wins, clean }) {
  const count = Object.keys(best).length
  const high = Math.max(0, ...Object.values(best).map(({ plan, seed }) => simulate(plan, seed).take))
  return `<section class="case-page">
    ${metaHeading('Casebook / Saved on this device', count + ' of 8 endings', `${plays} ${plays === 1 ? 'run' : 'runs'} · ${wins} ${wins === 1 ? 'escape' : 'escapes'} · ${clean} clean · ${money(high)} best take`, button('board', 'Return to getaway') + primary('next', 'Next driver'))}
    <p>Escape on each route to reveal its ending. Select an open case to plan that route or a solved one to replay your best run.</p>
    <div class="endings">${codes
      .map((code, i) => {
        const entry = best[code]
        return button(
          'ending-' + i,
          `<span>${icon(entry ? 'trophy' : 'git-fork')} ${code.split('').join(' → ')}</span><strong>${entry ? endings[i] : 'Open case'}</strong><small>${entry ? money(simulate(entry.plan, entry.seed).take) + ' · Replay' : 'Plan route →'}</small>`,
          entry ? 'solved' : '',
        )
      })
      .join('')}</div>
    <h2>Recent getaways</h2>
    ${history.length ? history.map(({ plan, seed }, j) => `<div class="past-run"><b>${driver(seed)} / ${routeCode(plan)}</b><span>${summary(simulate(plan, seed))}</span>${button('watch-' + j, icon('play') + ' Replay')}${button('load-' + j, icon('git-fork') + ' Branch')}</div>`).join('') : '<p>Finish a getaway to save the route. Replays and forecasts do not count as runs.</p>'}
  </section>`
}
export function inspection(plan, pin, seed) {
  const run = simulate(plan, seed),
    ref = simulate(pin || initial, seed)
  return `<h3>${summary(run)}</h3>
  ${run.trace
    .map(
      (
        step,
        i,
      ) => `<p><b>${step.target} · ${traceLine(step)}</b><br>${step.move} · ${step.reason} · ${step.arrival} s · ${step.distance} m away · ${step.range} m range<br>${step.cover} cover${step.focus ? ' including +20 timing bonus' : ''} · Risk ${step.risk}% · rolled ${step.roll} · ${step.heat} heat · ${money(step.loot)} in vault</p>
    ${button('branch-' + seed + '-' + i, icon('git-fork') + ' Branch from leg ' + (i + 1), 'link')}`,
    )
    .join('')}
  <p>First difference from ${pin ? 'pinned' : 'starting'} plan<br><b>${firstDifference(run, ref)}</b> · ${summary(ref)}</p>
  <div class="row">${button('replay-' + seed, 'Replay', 'btn')}${pin ? button('compare-' + seed, 'Replay pin', 'link') : ''}${button('take-' + seed, 'Take over', 'link')}</div>`
}
export const instructions = `<p>Get the vault through three districts before the heat meter reaches four. Choose A or B and a move at every fork. Riskier roads pay more. If spotted, you miss the pickup and gain heat.</p>
  <p>Match your move to the road for 50 points of cover. Cover reduces the road’s risk when the truck reaches the checkpoint in range and before the effect expires. Above 45 m or 4 s the field adds risk. A roll below the final risk means you were spotted.</p>
  <p>Auto deploys the field at the planned time. In Manual, press Space or Deploy on the road before the checkpoint. Time a move within the final second for 20 extra cover in range. Your timing is saved for trials and replays. A missed cast leaves you exposed.</p>
  <p>Use A/B to select a route, 1–3 for moves and Space to drive or pause. Rewind or branch from a replay to keep the same driver and earlier choices. Watch the heat meter and try all eight endings.</p>
  <p>Futures tests drivers 1001–1100. Trials uses 1–100. Pin a plan to compare runs. UGAS controls the truck’s field, cover, heat and loot. The game supplies the roads and seeded encounters.</p>`
