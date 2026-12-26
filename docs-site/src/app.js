import { zipSync, strToU8 } from 'fflate'
import { brief, createMover, example, version, runtimeVersion, objects } from './rules.js'
import { animate } from './worlds.js'

const $ = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
const page = document.body.dataset.page
const root = document.documentElement
const read = (key) => {
  try {
    return localStorage.getItem('ugas.' + key)
  } catch {
    return null
  }
}
const save = (key, value) => {
  try {
    localStorage.setItem('ugas.' + key, value)
  } catch {}
}
const dialog = $('#modal')
function modal(title, content) {
  $('#dialog-title').textContent = title
  $('#dialog-content').innerHTML = content
  dialog.showModal()
  dialog.scrollTop = 0
}
dialog.onclick = (e) => {
  if (e.target.closest('[data-close]') || e.target === dialog) {
    const r = dialog.getBoundingClientRect()
    if (
      e.target !== dialog ||
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      dialog.close()
  }
}
let toastTimeout
function notify(message) {
  const toast = $('#toast')
  toast.textContent = message
  clearTimeout(toastTimeout)
  toastTimeout = setTimeout(() => (toast.textContent = ''), 2800)
}
async function copy(text, label = 'Copied') {
  try {
    await navigator.clipboard.writeText(text)
    if (dialog.open) {
      const active = document.activeElement
      if (active?.matches('button')) {
        const original = active.innerHTML
        active.textContent = 'Copied'
        setTimeout(() => {
          if (active.isConnected) active.innerHTML = original
        }, 1500)
        return
      }
    }
    notify(label)
  } catch {
    modal('Copy text', '<textarea readonly rows="14" aria-label="Copy text"></textarea>')
    $('textarea').value = text
    $('textarea').select()
  }
}
function download(file, data, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([data], { type }))
  a.download = file
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
const menu = $('#menu')
const docsMenu = $('.doc-menu')
function expand(open) {
  if (open || menu.getAttribute('aria-expanded') === 'true') docsMenu.open = open
  $('#nav').classList.toggle('open', open)
  menu.setAttribute('aria-expanded', String(open))
}
matchMedia('(max-width: 900px)').addEventListener('change', () => {
  expand(false)
  docsMenu.open = false
})
menu.onclick = () => expand(menu.getAttribute('aria-expanded') !== 'true')
document.addEventListener('click', (e) => {
  if (menu.contains(e.target)) return
  if (docsMenu.contains(e.target) && !e.target.closest('a')) return
  docsMenu.open = false
  expand(false)
})
function theme(choice) {
  root.dataset.theme = choice
  const noire = choice === 'system' ? '(prefers-color-scheme: dark)' : choice === 'dark' ? 'all' : 'not all'
  all('source[data-noire]').forEach((source) => (source.media = noire))
  all('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.themeChoice === choice))
}
theme(root.dataset.theme || 'light')
all('[data-theme-choice]').forEach(
  (b) =>
    (b.onclick = () => {
      theme(b.dataset.themeChoice)
      save('theme', root.dataset.theme)
      $('#themes').hidePopover()
    }),
)
const docs = root.dataset.spec
const index = [
  ...['Action', 'Racing', 'Puzzle', 'Strategy'].map((name, i) => [
    'Demo',
    name,
    './#' + name.toLowerCase(),
    ['dash damage health', 'mud tires grip', 'cascade match combo', 'replay build economy'][i],
  ]),
  ['Templates', 'Genre packs', './#packs', 'RPG shooter combat sports casual survival'],
  [
    'Experiment',
    'Fix friendly fire',
    'playground/targeting/',
    'tags chess area radius requireTags 3D replay',
  ],
  [
    'Playtest',
    'Balance history',
    'playground/targeting/#why',
    'benchmark stats metrics trends experiments csv shots',
  ],
  ['Playground', 'The Impossible Heist', 'playground/heist/', 'simulation play game forecast vault'],
  ['Playground', 'Compare futures', 'playground/heist/#futures', 'branch escape route'],
  ['Playground', 'Heist casebook', 'playground/heist/#casebook', 'history replay endings'],
  ['Playground', 'Run 100 trials', 'playground/heist/#trials', 'seeds replay game'],
  [
    'Manual',
    'Gameplay effects',
    'manuals/#effects',
    'duration durationPolicy speed magnitude operation boost conveyor pinball racing multiply YAML',
  ],
  ...['Attributes', 'Tags', 'Abilities', 'Controllers', 'Playtests', 'Replay'].map((name) => [
    'Manual',
    name,
    'manuals/#' + name.toLowerCase(),
    'gameplay',
  ]),
  ['Agent guide', 'Copy a test brief', 'agents/', 'speed duration playtest AI skills llms'],
  ['Agent guide', 'Validation and grading', 'agents/#validation', 'error invalid schema reference tests'],
  [
    'Agent guide',
    'Agent skills',
    'agents/#agent-skills',
    'ugas-schema-author gameplay-creator-assistant ugas-harness',
  ],
  ['Libraries', 'JavaScript / TypeScript', 'libraries/#js', 'node npm runtime Godot Blender Unreal'],
  ['Libraries', 'Unity', 'libraries/#unity', 'C# engine runtime'],
  ['Benchmarks', 'Compare models', 'benchmarks/', 'cost agent task scores matrix repair authoring'],
  [
    'Schema',
    'gameplay_effect.json',
    docs + 'schemas/gameplay_effect.json',
    'duration durationPolicy speed magnitude modifiers',
  ],
  ['Specification', '§ 9 Gameplay effects', docs + '#_9_gameplay_effects', 'duration durationPolicy'],
  ['Specification', 'Full specification', docs, 'UGAS versions'],
  ['Specification', 'Genre packs', docs + 'genres/index.html', 'rpg racing'],
]
function search() {
  modal(
    'Search UGAS',
    '<input type="search" placeholder="Try duration, Unity, replay…" aria-label="Search UGAS"><div id="matches"></div>',
  )
  const field = $('input[type=search]')
  field.oninput = () => {
    const matches = index.filter((row) =>
      field.value
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .every((word) => row.join(' ').toLowerCase().includes(word)),
    )
    $('#matches').innerHTML =
      matches
        .map(([type, label, path]) => `<a href="${path}" data-close><small>${type}</small> ${label}</a>`)
        .join('') || '<p>No matching pages. Try “speed” or “agents”.</p>'
  }
  field.onkeydown = (e) => {
    if (e.key === 'Enter') $('#matches a')?.click()
  }
  field.oninput()
  field.focus()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (menu.getAttribute('aria-expanded') === 'true') {
      expand(false)
      menu.focus()
    } else if (docsMenu.open) {
      docsMenu.open = false
      docsMenu.querySelector('summary').focus()
    }
  }
  if (!dialog.open && (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key === 'k'))) {
    e.preventDefault()
    search()
  }
})

const query = new URLSearchParams(location.search)
const valid = (value, min, max, fallback) =>
  Number.isInteger(+value) && +value >= min && +value <= max ? +value : fallback
const object = valid(query.get('object') ?? 1, 0, 2, 1)
let seconds = valid(query.get('seconds') || read('duration'), 1, 10, 4)
const movers = () => objects.map((o) => createMover(o.base, seconds))
let actors = page === 'manuals' ? movers() : []
let remaining = 0
const demo = $('.worlds')
const labels = ['car', 'belt', 'ball']
const scene = page === 'manuals' ? object : 1

function sync() {
  save('duration', seconds)
  all('[data-seconds]').forEach((el) => (el.textContent = seconds + ' s'))
  all('[data-duration]').forEach((el) => (el.textContent = seconds === 1 ? '1 second' : seconds + ' seconds'))
  all('[data-step]').forEach(
    (el) => (el.disabled = seconds + +el.dataset.step > 10 || seconds + +el.dataset.step < 1),
  )
  all('a[href*="manuals/?"],a[href*="agents/?"],a[href="agents/"],a[href="manuals/"]').forEach((el) => {
    const url = new URL(el.href)
    url.searchParams.set('seconds', seconds)
    el.href = url
  })
  if ($('#observed')) {
    $('#observed').textContent =
      `The multiplier expires after ${seconds} s. The ${labels[object]} returns to ${objects[object].base} m/s.`
    $('.closeup').dataset.object = object
    all('.object-tab')[object].setAttribute('aria-current', 'page')
  }
  refresh()
}
let lastStatus
function refresh() {
  const status = remaining > 0 ? remaining.toFixed(1) + ' s' : null
  if (lastStatus === status) return
  lastStatus = status
  document.body.classList.toggle('boosted', !!status)
  all('.boost').forEach((el) => (el.textContent = status ? 'Boosted · ' + status : 'Boost ' + labels[object]))
  if ($('.meter')) $('.meter').textContent = actors[object].speed + ' m/s'
}
all('[data-step]').forEach(
  (el) =>
    (el.onclick = () => {
      seconds += +el.dataset.step
      actors = movers()
      remaining = 0
      const url = new URL(location.href)
      url.searchParams.set('seconds', seconds)
      // A downloaded file cannot rewrite its query string in every browser.
      if (location.protocol !== 'file:') history.replaceState(null, '', url)
      sync()
    }),
)
sync()
const animation =
  demo &&
  animate($('canvas'), (dt) => {
    if (remaining > 0) {
      remaining = Math.max(0, remaining - dt)
      actors.forEach((a) => a.tick(remaining ? dt : dt + 0.000001))
      refresh()
    }
    return actors.map((a, i) => a.speed / objects[i].base)
  })
function showData() {
  modal(
    'SpeedBoost',
    `<div class="kicker">Gameplay effect / ${version}</div><pre id="yaml"></pre>
    <p>The multiplier changes the current Speed for ${seconds} s. Each host decides how to turn that number into motion.</p>
    <div class="row"><button class="btn" data-action="copy-data">Copy YAML</button>
    <a class="link" href="manuals/?object=${scene}&seconds=${seconds}">Open lesson</a>
    <button class="link" data-action="download">Test case ↓</button></div>`,
  )
  const code = example(seconds)['entities/boost.yaml']
  for (const line of code.split('\n')) {
    const node = document.createElement(line.startsWith('duration:') ? 'mark' : 'span')
    node.textContent = line + '\n'
    $('#yaml').append(node)
  }
}
function assignment() {
  const name = objects[scene].name
  const task =
    scene === 1
      ? brief(seconds)
      : `Apply SpeedBoost to ${name} for ${seconds} s. Check Speed before, during and at expiry. Expect ${objects[scene].base}, ${2 * objects[scene].base} and ${objects[scene].base} m/s. Use ${version} and @ugas/runtime ${runtimeVersion}. Report inputs and observed values. Adapt the conveyor reference files below.`
  const files = Object.entries(example(seconds))
    .map(([path, text]) => `## ${path}\n\n${text}`)
    .join('\n\n')
  return `${task}\nhttps://ugas.jbltx.com/manuals/?object=${scene}&seconds=${seconds}\n\n${files}`
}
const actions = {
  search,
  yaml: showData,
  'copy-data': () => copy(example(seconds)['entities/boost.yaml']),
  command: (el) => copy(el.querySelector('code').textContent),
  prompt: () => copy($('#prompt').textContent, 'Prompt copied'),
  brief: () => copy(assignment(), 'Brief and test files copied'),
  markdown: () =>
    copy(
      '# ' +
        $('h1').textContent +
        '\n\n' +
        [...document.querySelectorAll('article p, article h2, article pre')]
          .map((el) => (el.matches('h2') ? '## ' : '') + el.innerText)
          .join('\n\n') +
        '\n\n' +
        assignment(),
      'Markdown copied',
    ),
  download: () =>
    download(
      'ugas-conveyor-' + seconds + 's.zip',
      zipSync(Object.fromEntries(Object.entries(example(seconds)).map(([p, t]) => [p, strToU8(t)]))),
      'application/zip',
    ),
  motion: () => animation.toggle(),
  boost: () => {
    actors = movers()
    actors.forEach((a) => a.activate())
    remaining = seconds
    refresh()
  },
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]')
  if (el) actions[el.dataset.action]?.(el)
})
function section() {
  const target = document.getElementById(location.hash.slice(1))
  const group = target?.closest('details')
  if (group && !group.open) {
    group.open = true
    target.scrollIntoView()
  }
}
section()
window.addEventListener('hashchange', section)

export { copy, modal, download, notify, read, save }
