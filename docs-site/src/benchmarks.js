import { benchmarkGuide } from './project.js'

// Entirely fictional comparison. A single pass vector drives all views and
// exports so that task totals always add up to the leaderboard score.
const tasks = ['Speed boost', 'Camera delay', 'Energy cost', 'Shield expiry', 'Lap bonus', 'Factory cooldown']
const sample = [
  ['Model A', 15, 9, '18k', '$0.42', 51],
  ['Model B', 10, 11, '12k', '$0.24', 36],
  ['Model C', 12, 6, '15k', '$0.31', 48],
].map(([name, create, fix, tokens, cost, time], index) => ({
  name,
  tokens,
  cost,
  time,
  runs: Array.from({ length: 30 }, (_, i) => {
    const build = i < 18
    const group = build ? 'Authoring' : 'Repair'
    const id = build ? i : i - 18
    const pass = (id * 5 + index * 7) % (build ? 18 : 12) < (build ? create : fix)
    return { group, id: i + 1, task: tasks[id % 6], variant: 1 + Math.floor(id / 6), pass }
  }),
}))
const labels = ['All tasks', 'Authoring', 'Repair']
function results(model, filter) {
  const rows = model.runs.filter((r) => !filter || r.group === labels[filter])
  const count = rows.filter((r) => r.pass).length
  return { count, total: rows.length, pct: Math.round((100 * count) / rows.length) }
}
export function benchmarks({ actions, download, modal }) {
  const $ = (s) => document.querySelector(s)
  let selected = [0, 1],
    filter = 0,
    view = 0
  actions.scores = () =>
    download(
      'ugas-sample.json',
      JSON.stringify(
        {
          source: 'Illustrative fictional examples only',
          taskGroup: labels[filter],
          models: selected.map((id) => ({
            ...sample[id],
            runs: sample[id].runs.filter((r) => !filter || r.group === labels[filter]),
          })),
        },
        null,
        2,
      ),
    )
  function render() {
    const pair = selected.map((i) => sample[i])
    $('#comparison').innerHTML =
      `<div class="between"><h2>Pass rate by task</h2><div class="key">${pair.map((m) => `<span>${m.name}</span>`).join('')}</div></div>
      ${[1, 2]
        .map(
          (group) => `<button class="bars" data-filter="${group}" aria-pressed="${group === filter}">
      ${labels[group]}<span>${pair
        .map((m) => {
          const { pct, count, total } = results(m, group)
          return `<span class="bar" title="${m.name} · ${count} of ${total}" aria-label="${m.name} · ${count} of ${total}" style="--width:${pct}%"><b>${pct}%</b></span>`
        })
        .join('')}</span></button>`,
        )
        .join('')}`
    $('#filter').selectedIndex = filter
    document
      .querySelectorAll('[data-view]')
      .forEach((b) => b.setAttribute('aria-pressed', +b.dataset.view === view))
    let content
    if (view === 0) {
      content = `<div class="scroll"><table><thead><tr>${['Model', 'Passed', 'Pass rate', 'Tokens', 'Cost', 'Time'].map((name) => `<th>${name}</th>`).join('')}</tr></thead>
      <tbody>${sample
        .map((m, i) => {
          const { count, total, pct } = results(m, filter)
          return `<tr><th><button data-model="${i}" aria-pressed="${selected.includes(i)}"><span class="check class${selected.indexOf(i)}">${selected.includes(i) ? '✓' : ''}</span>${m.name}</button></th><td>${count} / ${total}</td><td>${pct}%</td><td>${m.tokens}</td><td>${m.cost}</td><td>${m.time} s</td></tr>`
        })
        .join(
          '',
        )}</tbody></table></div><small>Choose another model to replace the first selection. Open the task matrix to inspect each grade.</small>`
    } else if (view === 1) {
      content = `<p>Choose a task to inspect the two sample grades.</p><div class="matrix">${pair[0].runs
        .filter((r) => !filter || r.group === labels[filter])
        .map(
          (r) =>
            `<button data-task="${r.id}"><span>${r.group} / ${r.id}</span>${r.task}<b>${pair.map((m) => (m.runs[r.id - 1].pass ? '✓' : '×')).join(' &nbsp; ')}</b></button>`,
        )
        .join('')}</div>`
    } else {
      content = `<div class="lesson"><h2>No published runs loaded</h2><p>Each recorded run needs a model, configuration, task set, runner and versioned gameplay data. This sample has a single fictional batch. It cannot establish a performance trend.</p><a class="link" href="${benchmarkGuide}#results-site">How runs are published ↗</a></div>`
    }
    $('#scores').innerHTML = content
  }
  $('#filter').onchange = (e) => {
    filter = e.target.selectedIndex
    render()
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button')
    if (!b) return
    const { filter: group, model, view: tab, task } = b.dataset
    if (model !== undefined) {
      if (selected.includes(+model)) selected = selected.toReversed()
      else selected = [selected[1], +model]
    } else if (group) {
      filter = +group === filter ? 0 : +group
      view = 1
    } else if (tab !== undefined) view = +tab
    else if (task) {
      const r = sample[0].runs[+task - 1]
      modal(
        r.task,
        `<div class="sample kicker">Sample data</div><p>${r.group} / Task ${task} / Variant ${r.variant}</p>${selected.map((i) => `<p>${sample[i].name} <b>${sample[i].runs[+task - 1].pass ? 'Passed' : 'Failed'}</b></p>`).join('')}<p>Illustrative grades only. There is no model submission or replay for this task.</p>`,
      )
      return
    } else return
    render()
    if (model !== undefined) $(`[data-model="${model}"]`).focus()
  })
  render()
}
