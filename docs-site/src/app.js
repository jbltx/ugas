import { learningIndex } from './handbook.js'
import { chapters } from './quest/chapters.js'
import { journeyStorage, isNight } from './preferences.js'

const $ = (selector) => document.querySelector(selector)
const all = (selector) => [...document.querySelectorAll(selector)]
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
const menu = $('#menu')
function expand(open) {
  $('#nav').classList.toggle('open', open)
  menu.setAttribute('aria-expanded', String(open))
}
menu.onclick = () => expand(menu.getAttribute('aria-expanded') !== 'true')
matchMedia('(max-width: 900px)').addEventListener('change', () => expand(false))
document.addEventListener('click', (e) => {
  if (!menu.contains(e.target)) expand(false)
})

function theme(choice) {
  const dark = isNight(choice)
  root.dataset.theme = dark ? 'dark' : 'light'
  all('source[data-noire]').forEach((source) => (source.media = dark ? 'all' : 'not all'))
  all('[data-theme-choice]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.themeChoice === choice))
}
function sync() {
  theme(read('theme') || 'light')
  try {
    const progress = JSON.parse(localStorage.getItem(journeyStorage))
    const current = progress?.current?.n
    for (const el of all('[data-journey]')) {
      const active = chapters[current - 1] && (current > 1 || progress.current.commands.length)
      el.querySelector('span').textContent = active ? 'Continue Journey' : 'Start Journey'
      const note = $('[data-journey-progress]')
      if (note)
        note.textContent = active
          ? 'Chapter ' + current + ' · ' + chapters[current - 1].title
          : '16 playable chapters'
    }
    for (const el of all('[data-completed]')) {
      const complete = progress?.done?.includes(+el.dataset.completed) ?? false
      el.classList.toggle('complete', complete)
      el.title = complete ? 'Completed' : ''
    }
  } catch {}
}
sync()
window.addEventListener('pageshow', sync)
window.addEventListener('storage', sync)
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', sync)
for (const b of all('[data-theme-choice]'))
  b.onclick = () => {
    theme(b.dataset.themeChoice)
    save('theme', b.dataset.themeChoice)
    $('#themes').hidePopover()
  }

const spec = root.dataset.spec
// A page without a <base> (the benchmark report) names the way back to the site root.
const home = root.dataset.home || ''
const index = [
  ['Game', 'Journey · The Ember Sanctum', 'journey/', 'play action RPG Winter Frost Noire'],
  ['Docs', 'RPG learning path', 'docs/', 'lessons tutorials chapters'],
  ['Docs', 'Concept reference', 'docs/reference/', 'YAML rules'],
  ...learningIndex(),
  ['Demo', 'Phase Dash', './#action', 'dash damage health drone'],
  ['Demo', 'Red Mesa', './#racing', 'racing rally car drift mud asphalt tire grip stacking modifiers'],
  ['Demo', 'Gem Grove', './#puzzle', 'cascade match combo'],
  ['Demo', 'Iron Pass', './#strategy', 'replay build economy'],
  ['Libraries', 'JavaScript and TypeScript', 'libraries/#js', 'library JS runtime installation npm node'],
  ['Libraries', 'Unity', 'libraries/#unity', 'library C# installation package manager'],
  ['Benchmarks', 'Model benchmarks', 'benchmarks/', 'agents models performance'],
  ['Specification', 'Full spec', spec, 'reference'],
  ['Specification', 'Schemas', spec + 'schemas/bundle.json', 'JSON validation'],
  ['Specification', 'Genre packs', spec + 'genres/index.html', 'RPG examples'],
]
function results(input, container) {
  const words = input.value.trim().toLowerCase().split(/\s+/)
  const entries = index.filter((row) => words.every((w) => row.join(' ').toLowerCase().includes(w)))
  const links = entries.map(([type, label, path]) => {
    const a = document.createElement('a')
    a.href = /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(path) ? path : home + path
    const small = document.createElement('small')
    small.textContent = type
    a.append(small, label)
    if (dialog.open) a.dataset.close = ''
    return a
  })
  container.replaceChildren(...links)
  if (!links.length) container.textContent = 'No results. Try “mana”, “tags” or “agent”.'
  return entries.length
}
const inline = $('#learn-search')
function showResults() {
  const hasQuery = !!inline.value.trim()
  $('#doc-results').hidden = !hasQuery
  $('#doc-page').hidden = hasQuery
  if (hasQuery) {
    const count = results(inline, $('#doc-results div'))
    $('#doc-results p').textContent =
      count + ' result' + (count === 1 ? '' : 's') + ' for “' + inline.value.trim() + '”'
  }
}
if (inline) {
  inline.oninput = () => {
    showResults()
    if (scrollY > $('#top').offsetHeight) window.scrollTo(0, 0)
  }
  inline.onkeydown = (e) => {
    if (e.key === 'Enter') $('#doc-results:not([hidden]) a')?.click()
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('a') && inline.value) {
      inline.value = ''
      showResults()
    }
  })
}
function search() {
  modal(
    'Search UGAS',
    '<input type="search" placeholder="Try mana, cooldowns or Unity…" aria-label="Search UGAS"><div id="matches"></div>',
  )
  const field = $('#modal input')
  field.oninput = () => results(field, $('#matches'))
  field.onkeydown = (e) => {
    if (e.key === 'Enter') $('#matches a')?.click()
  }
  field.oninput()
  field.focus()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') {
    expand(false)
    menu.focus()
  }
  if (
    !dialog.open &&
    ((e.key === '/' && !e.target.matches('input,textarea')) || ((e.metaKey || e.ctrlKey) && e.key === 'k'))
  ) {
    e.preventDefault()
    search()
  }
})
const actions = {
  search,
  command: (el) => copy(el.querySelector('code').textContent),
  prompt: () => copy($('#prompt').textContent, 'Prompt copied'),
  'copy-yaml': (el) => copy(el.closest('.sample').querySelector('code').textContent, 'YAML copied'),
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]')
  if (el) actions[el.dataset.action]?.(el)
})
function section() {
  const target = document.getElementById(location.hash.slice(1))
  if (target?.tagName === 'DETAILS') target.open = true
  if (target) target.scrollIntoView()
}
section()
window.addEventListener('hashchange', section)
export { copy, modal }
