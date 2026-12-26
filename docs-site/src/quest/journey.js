import { zipSync, strToU8 } from 'fflate'
import { runtimeInfo } from '@ugas/runtime'
import { stringify } from 'yaml'
import { chapters, labels, skills } from './chapters.js'
import { files } from './definitions.js'
import { Session, playback, timers, hz, hp, abilities, mobs } from './session.js'
import { journeyStorage as storage, isNight } from '../preferences.js'
import { stage, yaw } from './stage.js'

const $ = (s) => document.querySelector(s)
const icon = (name) => __SANCTUM_ICONS__[name]
const pad = (n) => String(n).padStart(2, '0')
const decimal = (n) => Number(n.toFixed(2))

const dialog = $('dialog')
const keys = new Set()
const short = matchMedia('(max-width:850px)')
const tracker = $('#steps')
const keyMap = {
  KeyE: 'interact',
  KeyQ: 'flame',
  KeyF: 'spin',
  KeyR: 'heal',
  Space: 'attack',
  ShiftLeft: 'dash',
  ShiftRight: 'dash',
}
const moveKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']
let sim,
  world,
  night = false,
  paused = false,
  replay = null,
  lastFight = null,
  done = new Set(),
  wasPaused = false
let recording,
  configLock = '',
  controlLock = '',
  lastLog,
  displayTick = -1
const originalLabel = $('#progressLabel')
for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon)
for (const c of chapters) tracker.append(document.createElement('span'))
function button(label, fn, style = 'secondary', sign) {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = style
  b.innerHTML = (sign ? icon(sign) : '') + '<span>' + label + '</span>'
  b.onclick = fn
  return b
}
function paragraph(text) {
  const p = document.createElement('p')
  p.textContent = text
  return p
}
function line(name, text) {
  const row = document.createElement('div')
  row.className = 'line'
  row.append(name)
  const val = document.createElement('b')
  val.textContent = text
  row.append(val)
  return row
}
function remember() {
  if (!sim || replay) return
  const current = sim.trace()
  // A long free-play practice run can always restart at its checkpoint.
  if (current.ticks > hz * 600) {
    current.ticks = 0
    current.commands = []
  }
  try {
    localStorage.setItem(storage, JSON.stringify({ current, night, done: [...done], lastFight }))
  } catch {}
}
function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(storage))
    if (!saved?.current) return
    const { current } = saved
    if (!chapters[current.n - 1] || current.ticks > hz * 600 || !Array.isArray(current.commands)) return
    const r = playback(current)
    while (r.step()) {}
    sim = r.sim
    sim.command('direction', [0, 0])
    if (saved.night && !localStorage.getItem('ugas.theme')) localStorage.setItem('ugas.theme', 'dark')
    lastFight = saved.lastFight
    done = new Set(saved.done)
    paused = sim.fighting
  } catch {
    sim = null
  }
}
function change(n, rules, seed) {
  release()
  dialog.close()
  replay = null
  sim = new Session(n, rules, seed)
  paused = false
  refresh()
  remember()
}
function restart() {
  if (replay) stopReplay()
  change(sim.n, sim.rules, sim.seed)
}
function advance() {
  if (replay || !sim.complete || sim.n >= 16) return
  if (sim.n === 15) lastFight = sim.trace()
  done.add(sim.n)
  change(sim.n + 1, sim.rules, sim.nextSeed())
}
function refresh() {
  configLock = ''
  controlLock = ''
  lastLog = null
  displayTick = -1
  $('aside').scrollTop = 0
  $('#docs').href = 'docs/#chapter-' + sim.n
  $('h1').textContent = sim.chapter.title
  $('#topic').textContent = pad(sim.n) + '  /  ' + sim.chapter.topic
  $('#explanation').textContent = sim.chapter.intro
  progress()
  palette()
  update()
}
function progress() {
  originalLabel.textContent = pad(sim.n) + ' / 16'
  Array.from(tracker.children).forEach((el, i) => {
    el.className = i === sim.n - 1 ? 'current' : done.has(i + 1) ? 'passed' : ''
  })
}
function palette() {
  document.documentElement.dataset.theme = night ? 'night' : 'frost'
  const theme = night ? 'Noire' : 'Winter Frost'
  $('#theme').innerHTML = icon(night ? 'moon' : 'snowflake') + '<span>' + theme + '</span>'
  $('#theme').setAttribute('aria-label', theme + ' · switch theme')
  world.theme(night)
  $('#pause').innerHTML = icon(paused ? 'play' : 'pause')
  $('#pause').setAttribute('aria-label', paused ? 'Resume' : 'Pause')
}
function send(type, arg) {
  if (!world || dialog.open || paused || replay) return
  sim.command(type, arg)
  update()
}
function select(id, coordinates) {
  if (id === 'floor') return send('walk', coordinates)
  if (id === 'marker') return send('walk', [sim.marker.x, sim.marker.z])
  if (mobs.includes(id)) {
    send('focus', id)
    if (sim.n === 9) return send('use', 'interact')
    if (sim.n === 10) return send('use', 'attack')
    return
  }
  send('use', 'interact')
}
function showRule() {
  const { rule, host } = sim.chapter
  const edit = $('#edit')
  edit.replaceChildren()
  if (!rule || sim.started || replay) return
  const [key, label, min, max, step, , unit] = rule
  const val = sim.rules[key]
  edit.innerHTML =
    '<label for="parameter">' +
    label +
    (host ? ' · game' : '') +
    '<output>' +
    val +
    unit +
    '</output></label><input id="parameter" type="range" min="' +
    min +
    '" max="' +
    max +
    '" step="' +
    step +
    '" value="' +
    val +
    '">'
  const input = $('#parameter')
  input.oninput = () => {
    const num = Number(input.value)
    $('#edit output').textContent = num + unit
    sim = new Session(sim.n, { ...sim.rules, [key]: num }, sim.seed)
    update()
  }
  input.onchange = remember
}
function use(id) {
  return () => send('use', id)
}
function task() {
  const c = sim.chapter
  const n = sim.n
  const more = $('#more')
  const objective = $('#objective')
  const cta = $('#cta')
  cta.replaceChildren()
  more.replaceChildren()
  objective.classList.toggle('done', sim.complete)
  $('#objective i').innerHTML = icon(sim.complete ? 'circle-check' : 'focus')
  let text = c.goal
  function primary(label, fn, sign = 'arrow-right') {
    cta.replaceChildren(button(label, fn, 'primary', sign))
  }
  if (replay) {
    text =
      'Playing your recorded inputs from the same checkpoint. Watch the effects and event log as they happen.'
    primary('Return to play', stopReplay, 'arrow-right')
  } else if (sim.defeated) {
    text = 'The Wanderer fell. Retry with the same rules or adjust the encounter.'
    primary('Retry chapter', restart, 'rotate-ccw')
  } else if (paused) {
    text = 'The world is paused. Resume to move or use an item.'
    primary('Resume', () => $('#pause').click(), 'play')
  } else if (n === 16 && !sim.alive.length) {
    text = sim.complete ? 'Encounter complete. Try a different enemy or replay this fight.' : c.goal
    const fought = sim.commands.some((c) => c[1] === 'encounter')
    for (const id of fought || lastFight ? mobs : mobs.slice(1))
      more.append(button(labels[id], () => send('encounter', id)))
    if (fought) primary('Replay this run', watch, 'play')
    else if (lastFight) primary('Replay Sentinel fight', watch, 'play')
    else primary('Fight Guardian', () => send('encounter', 'guardian'), 'sword')
  } else if (sim.complete) {
    text = c.result
    primary('Next · ' + chapters[n].title, advance)
    if (n === 7) more.append(button('Inspect inventory', inventory, 'secondary', 'backpack'))
    if ([10, 13, 15].includes(n)) more.append(button('Replay encounter', watch, 'secondary', 'play'))
  } else if (!sim.started) {
    primary(c.button, () => send('begin'), 'sparkles')
  } else if (n === 3) {
    text = 'Walk to the orange beacon. Tap it or move with the arrow keys.'
    primary('Walk to beacon', () => select('marker'), 'footprints')
  } else if (n === 4) {
    text = 'Try moving now. The boost lasts three seconds.'
    primary('Walk across the floor', () => send('walk', [sim.hero.x < 0 ? 3.5 : -3.5, 1]), 'footprints')
  } else if (sim.prop || n === 9) {
    const label = { 5: 'Attune crystal', 6: 'Draw mana', 7: 'Open chest', 9: 'Mark Guardian' }[n]
    text = 'Select the target or press E. The Wanderer will walk within range before activating the ability.'
    primary(label, use('interact'), 'hand')
  } else if (n === 8) {
    text = sim.equipped
      ? 'Flame Strike is available. Unequip the sword to remove its grant.'
      : 'The grant is gone. Re-equip Emberbrand to restore it.'
    primary(sim.equipped ? 'Unequip Emberbrand' : 'Re-equip Emberbrand', () => send('equip'), 'sword')
  } else if (n === 14) {
    text = 'The first rune is active. Socket a second to stack their modifiers.'
    primary('Socket second rune', () => send('socket'), 'gem')
  } else if (!sim.equipped && ((n === 12 && !sim.used.has('flame')) || sim.target?.id === 'oracle')) {
    text = 'Flame Strike requires the sword. Equip Emberbrand to regain its ability.'
    primary('Equip Emberbrand', () => send('equip'), 'sword')
  } else if (n === 12) {
    const id = ['dash', 'flame', 'spin'].find((id) => !sim.used.has(id))
    primary('Use ' + skills[id][1], use(id), skills[id][2])
  } else if (sim.target) {
    const id = sim.target.id === 'oracle' ? 'flame' : 'attack'
    primary(
      (id === 'flame' ? 'Flame Strike · ' : 'Attack · ') + labels[sim.target.id],
      use(id),
      skills[id][2],
    )
    if (n === 16)
      text = 'Tap an enemy to target it. Use your skills or open the inspector to pause and read its effects.'
  }
  if (n === 16 && !replay) more.append(button('Export', download, 'secondary', 'download'))
  $('#objective span').textContent = text
}
function controls() {
  const bar = $('#controls')
  bar.replaceChildren()
  if (sim.moving) {
    const move = button('Tap to walk', guide, 'move', 'footprints')
    if (!short.matches)
      move.innerHTML =
        '<b>' +
        ['W', 'A', 'S', 'D'].map((k) => '<kbd data-key="' + k + '">' + k + '</kbd>').join('') +
        '</b>Move'
    bar.append(move)
  }
  for (const id of sim.actions) {
    const [key, label, symbol] = skills[id]
    const def = sim.docs['GA_' + abilities[id]]
    const cost = def?.cost ? -sim.docs[def.cost].modifiers[0].magnitude : 0
    const el = button(label, use(id), 'ability', symbol)
    el.dataset.use = id
    el.title = label + ' · ' + key + (cost ? ' · ' + cost + ' MP' : '')
    el.innerHTML += '<kbd>' + key + (cost ? ' · ' + cost + ' MP' : '') + '</kbd><em></em>'
    bar.append(el)
  }
}
function stamp(entry) {
  const el = document.createElement('div')
  el.className = 'entry ' + entry.kind
  el.innerHTML = '<time>' + (entry.tick / hz).toFixed(1) + 's</time>'
  el.append(entry.text)
  return el
}
function vitalBar(title, value, max, style = '') {
  return (
    '<div class="bar ' +
    style +
    '"><label>' +
    title +
    '</label><div><span style="width:' +
    (100 * value) / max +
    '%"></span></div>' +
    Math.ceil(value) +
    ' / ' +
    max +
    '</div>'
  )
}
function setMarkup(el, html) {
  if (el.dataset.markup !== html) {
    el.dataset.markup = html
    el.innerHTML = html
  }
}
function update() {
  const p = sim.hero,
    n = sim.n
  if (sim.complete && !replay && !done.has(n)) {
    done.add(n)
    progress()
    remember()
  }
  const key = [
    n,
    paused,
    sim.started,
    sim.complete,
    sim.defeated,
    sim.equipped,
    sim.stage,
    sim.runes,
    sim.target?.id,
    n === 12 && sim.used.size,
  ].join('/')
  if (configLock !== key) {
    configLock = key
    showRule()
    task()
  }
  // An extra attack tap must not advance the lesson while the opponent falls.
  if (!paused && !replay && sim.complete && [10, 13, 15, 16].includes(n)) {
    $('#cta button').disabled = sim.enemies.some((foe) => foe.dead && sim.time < foe.until)
  }
  const actions = sim.moving + ' ' + sim.actions.join('/') + short.matches
  if (actions !== controlLock) {
    controlLock = actions
    controls()
  }
  $('#bag').hidden = !(n >= 8 || (n === 7 && sim.complete))
  $('#place').hidden = !!p
  $('#vitals').hidden = !p
  const metrics = []
  const live = p ? timers(p, sim.docs, sim.time) : []
  if (p) {
    const gc = p.gc
    const value = (k) => decimal(gc.currentValue(k))
    const speed = n >= 3 ? ' · ' + value('Speed') + ' m/s' : ''
    const mana = n >= 6 ? vitalBar('MP', value('Mana'), 60, 'mp') : ''
    const tag = gc.tagCount('State.Slow')
      ? 'Slowed'
      : gc.tagCount('State.Dodging')
        ? 'Dodging'
        : gc.tagCount('State.Haste')
          ? 'Haste'
          : ''
    setMarkup(
      $('#vitals'),
      '<strong>Wanderer <small>' +
        tag +
        speed +
        '</small></strong>' +
        vitalBar('HP', hp(p), sim.rules.health) +
        mana,
    )
    if (n === 3 || n === 4)
      metrics.push('Base ' + gc.baseValue('Speed'), 'Current ' + value('Speed') + ' m/s')
    if (n >= 8 && n !== 12)
      metrics.push('Damage ' + value('WeaponDamage'), sim.equipped ? 'Sword equipped' : 'Unarmed')
    if (n === 8)
      metrics.push(
        gc.grantedAbilities().some((g) => g.ability === 'GA_FlameStrike')
          ? 'Flame Strike granted'
          : 'No skill grant',
      )
    if (n === 12)
      for (const id of ['dash', 'flame', 'spin'])
        metrics.push((sim.used.has(id) ? '✓ ' : '○ ') + skills[id][1])
    if (n >= 11 && n !== 12) metrics.push(sim.potions + ' elixirs')
    for (const timer of live)
      if (['GE_Slow', 'GE_Haste'].includes(timer.effect))
        metrics.push(timer.effect.slice(3) + ' ' + timer.seconds.toFixed(1) + 's')
    const recent = sim.commands.at(-1)
    for (const b of document.querySelectorAll('[data-use]')) {
      const id = b.dataset.use
      b.disabled = !!replay || paused || sim.defeated
      const cooldown = live.find((c) => c.effect === 'GE_' + abilities[id] + 'Cooldown')
      const text = cooldown ? cooldown.seconds.toFixed(1) + 's' : ''
      if (b.lastChild.textContent !== text) b.lastChild.textContent = text
      b.classList.toggle(
        'pressed',
        recent?.[1] === 'use' && recent[2] === id && sim.tick - recent[0] < hz * 0.25,
      )
    }
    if (replay) {
      const [x, z] = sim.direction
      const side = x * Math.cos(yaw) - z * Math.sin(yaw)
      const forward = -x * Math.sin(yaw) - z * Math.cos(yaw)
      for (const [i, el] of document.querySelectorAll('[data-key]').entries())
        el.classList.toggle('pressed', [forward, -side, -forward, side][i] > 0.5)
    }
  } else if (n === 1) metrics.push('Actors 0', sim.started ? 'Clock running' : 'Clock stopped')
  setMarkup(
    $('#metrics'),
    metrics.map((m) => '<span class="' + (m.startsWith('✓') ? 'done' : '') + '">' + m + '</span>').join(''),
  )
  const latest = sim.log.at(-1)
  if (lastLog !== latest) {
    lastLog = latest
    $('#events').replaceChildren(
      ...(latest ? sim.log.slice(-3).map(stamp) : [paragraph('Your actions will appear here.')]),
    )
  }
  const alert =
    replay && paused
      ? 'Replay paused'
      : paused
        ? 'Paused · resume to play'
        : sim.defeated
          ? 'Wanderer defeated'
          : sim.hero?.gc.tagCount('State.Slow')
            ? 'Slowed by the Oracle'
            : latest && sim.tick - latest.tick < 55 && latest.kind === 'warn'
              ? latest.text
              : sim.destination?.action
                ? 'Moving into range…'
                : ''
  if ($('#status').textContent !== alert) $('#status').textContent = alert
  $('#exitReplay').hidden = !replay
  if (replay) $('#exitReplay').textContent = 'Replay · ' + sim.time.toFixed(1) + 's · Return to play'
}
function modal(title) {
  release()
  $('#modalName').textContent = title
  const content = $('#content')
  content.replaceChildren()
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  return content
}
function row(...items) {
  const el = document.createElement('div')
  el.className = 'row'
  el.append(...items)
  return el
}
function chaptersMenu() {
  if (replay) stopReplay()
  const content = modal('Journey chapters')
  content.append(
    paragraph(
      'Green numbers show completed chapters. Jumping starts that chapter at its checkpoint with your current settings.',
    ),
  )
  const grid = document.createElement('div')
  grid.className = 'grid'
  chapters.forEach((c, i) => {
    const n = i + 1
    const el = button(
      '<b>' + pad(n) + '</b> ' + c.title,
      () => change(n, sim.rules),
      (done.has(n) ? 'passed ' : '') + (n === sim.n ? 'current' : ''),
    )
    el.dataset.chapter = n
    grid.append(el)
  })
  content.append(
    grid,
    button(
      'Start over',
      () => {
        const confirm = modal('Restart Journey?')
        confirm.append(
          paragraph('This clears your progress and custom settings on this device.'),
          button(
            'Clear progress and restart',
            () => {
              done.clear()
              lastFight = null
              change(1)
            },
            'primary',
          ),
          button('Cancel', chaptersMenu),
        )
      },
      'secondary',
      'rotate-ccw',
    ),
  )
}
function inventory() {
  const content = modal('Inventory')
  if (paused || replay) content.append(paragraph('Return to live play to use your items.'))
  for (const [id, title, description] of [
    ['brand', 'Emberbrand', sim.equipped ? 'Equipped · Flame Strike granted' : 'Stored · no skill grant'],
    ['elixir', 'Ruby elixir × ' + sim.potions, 'Restores up to ' + sim.rules.healing + ' HP'],
  ]) {
    const el = document.createElement('div')
    el.className = 'item'
    const thumbnail = new Image()
    thumbnail.alt = ''
    thumbnail.src = id === 'brand' ? __EMBERBRAND_IMAGE__ : __ELIXIR_IMAGE__
    const details = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = title
    details.append(name, paragraph(description))
    el.append(thumbnail, details)
    if (
      !paused &&
      !replay &&
      !sim.defeated &&
      ((id === 'brand' && sim.n >= 8) || (id === 'elixir' && sim.n >= 11))
    )
      el.append(
        button(id === 'brand' ? (sim.equipped ? 'Unequip' : 'Equip') : 'Drink', () => {
          dialog.close()
          if (id === 'brand') send('equip')
          else send('use', 'heal')
        }),
      )
    content.append(el)
  }
  if (sim.runes) content.append(line('Socketed runes', sim.runes + ' / 2'))
  if (sim.n === 7) content.append(paragraph('Equip your sword in the next chapter.'))
}
function guide() {
  const content = modal(sim.chapter.title)
  content.append(
    paragraph(sim.chapter.intro),
    paragraph(sim.chapter.goal),
    paragraph(
      'Walk with WASD, arrows or a tap on the floor. Select the label above an object or enemy to target it. Scroll to zoom. Tap the focus icon to reset.',
    ),
    ...sim.actions.map((id) => line(skills[id][1], skills[id][0])),
    paragraph(
      'Open the rule inspector to pause the world. Retry returns to the start of the chapter so you can change a setting.',
    ),
    row(button('Event log', historyView), button('Chapters', chaptersMenu)),
  )
}
function historyView() {
  const content = modal('Event log')
  content.append(
    row(button('Replay', watch, 'secondary', 'play'), button('Export', download, 'secondary', 'download')),
  )
  if (!sim.log.length) content.append(paragraph('The log is empty. Try an action in this chapter.'))
  for (const entry of sim.log.slice().reverse()) content.append(stamp(entry))
}
function inspect() {
  const content = modal('Inspect rules')
  const input = document.createElement('select')
  input.setAttribute('aria-label', 'UGAS definition')
  for (const name of Object.keys(sim.docs)) input.add(new Option(name, name))
  input.value = sim.chapter.file
  const code = document.createElement('pre')
  input.onchange = () => (code.textContent = stringify(sim.docs[input.value]))
  input.onchange()
  content.append(
    paragraph(
      'These YAML definitions drive this chapter. The game positions characters, manages inventory and sends inputs.',
    ),
    input,
    code,
  )
  if (sim.hero) {
    const gc = sim.hero.gc
    if (sim.target) {
      const enemy = sim.target
      content.append(
        line(labels[enemy.id] + ' · Health', decimal(hp(enemy))),
        line('Target tags', [...enemy.gc.explicitTags().keys()].join(', ') || 'None'),
      )
    }
    content.append(line('Health · base / current', gc.baseValue('Health') + ' / ' + decimal(hp(sim.hero))))
    if (sim.n >= 3)
      content.append(
        line('Speed · base / current', gc.baseValue('Speed') + ' / ' + decimal(gc.currentValue('Speed'))),
      )
    if (sim.n >= 6)
      content.append(
        line(
          'Mana · current / maximum',
          decimal(gc.currentValue('Mana')) + ' / ' + gc.currentValue('MaxMana'),
        ),
      )
    if (sim.n >= 8)
      content.append(
        line(
          'Damage · base / current',
          gc.baseValue('WeaponDamage') + ' / ' + decimal(gc.currentValue('WeaponDamage')),
        ),
      )
    content.append(line('Tags', [...gc.explicitTags().keys()].join(', ') || 'None'))
    for (const e of timers(sim.hero, sim.docs, sim.time))
      content.append(line(e.effect, e.seconds === null ? 'Persistent' : e.seconds.toFixed(2) + ' s'))
    for (const g of gc.grantedAbilities()) content.append(line(g.ability, g.active ? 'Active' : 'Granted'))
  }
  content.append(
    row(
      button('Events', historyView, 'secondary', 'history'),
      button('Replay', watch, 'secondary', 'play'),
      button('Export ZIP', download, 'secondary', 'download'),
    ),
  )
}
function download() {
  const bundle = {}
  for (const file of files(sim.docs)) bundle['rules/' + file.path] = strToU8(file.text)
  bundle['journey.json'] = strToU8(
    JSON.stringify(
      { format: 'ugas-journey/1', runtime: runtimeInfo(), hz, trace: sim.trace(), events: sim.log },
      null,
      2,
    ),
  )
  bundle['README.txt'] = strToU8(
    'UGAS Journey · ' +
      sim.chapter.title +
      '\nLoad the YAML documents in rules/ as a UGAS game. journey.json records the website host’s checkpoint, inputs [tick, action, argument] and event log. The host owns movement, inventory, placement and enemy behavior.\n',
  )
  const a = document.createElement('a')
  a.download = 'ugas-journey-' + pad(sim.n) + '.zip'
  a.href = URL.createObjectURL(new Blob([zipSync(bundle)], { type: 'application/zip' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
function watch() {
  if (replay) {
    dialog.close()
    return
  }
  dialog.close()
  release()
  recording = sim
  wasPaused = paused
  const trace =
    sim.n === 16 && lastFight && !sim.commands.some((c) => c[1] === 'encounter') ? lastFight : sim.trace()
  replay = playback(trace)
  sim = replay.sim
  paused = false
  // Simulate the time spent reading the lesson before rendering the first input.
  const first = Math.min(trace.commands[0]?.[0] ?? 0, hz * 600)
  while (sim.tick < first && replay.step()) {}
  refresh()
}
function stopReplay() {
  sim = recording
  replay = null
  paused = wasPaused
  refresh()
}
function direction() {
  const down = (a, b) => Number(keys.has(a) || keys.has(b))
  const x = down('KeyD', 'ArrowRight') - down('KeyA', 'ArrowLeft')
  const z = down('KeyS', 'ArrowDown') - down('KeyW', 'ArrowUp')
  if (sim.moving && !replay)
    sim.command('direction', [x * Math.cos(yaw) + z * Math.sin(yaw), z * Math.cos(yaw) - x * Math.sin(yaw)])
  for (const [i, k] of ['W', 'A', 'S', 'D'].entries())
    $('[data-key="' + k + '"]')?.classList.toggle('pressed', !!down('Key' + k, moveKeys[i + 4]))
}
function release() {
  if (!keys.size) return
  keys.clear()
  direction()
}
async function start() {
  world = await stage(
    $('canvas'),
    $('#labels'),
    (f) => {
      $('progress').value = f
    },
    select,
  )
  restore()
  if (!sim) sim = new Session()
  const url = new URL(location.href)
  const chapter = Number(url.searchParams.get('chapter'))
  if (Number.isInteger(chapter) && chapters[chapter - 1] && chapter !== sim.n) {
    sim = new Session(chapter, sim.rules)
    paused = false
  }
  if (url.searchParams.has('chapter')) {
    url.searchParams.delete('chapter')
    history.replaceState(null, '', url)
  }
  function syncTheme() {
    try {
      const choice = localStorage.getItem('ugas.theme')
      if (choice) night = isNight(choice)
    } catch {}
    palette()
  }
  syncTheme()
  window.addEventListener('pageshow', syncTheme)
  window.addEventListener('storage', (e) => {
    if (e.key === 'ugas.theme') syncTheme()
  })
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', syncTheme)
  $('#theme').onclick = () => {
    night = !night
    try {
      localStorage.setItem('ugas.theme', night ? 'dark' : 'light')
    } catch {}
    palette()
    remember()
  }
  $('#center').onclick = world.reset
  $('#chapters').onclick = chaptersMenu
  $('#pause').onclick = () => {
    release()
    paused = !paused
    palette()
    update()
  }
  $('#bag').onclick = inventory
  $('#exitReplay').onclick = stopReplay
  $('#inspect').onclick = inspect
  $('#help').onclick = guide
  $('#history').onclick = historyView
  $('#restart').onclick = restart
  $('#close').onclick = () => dialog.close()
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close()
  }
  short.onchange = () => update()
  window.onkeydown = (e) => {
    if (dialog.open || e.altKey || e.metaKey || e.ctrlKey || e.target.matches('input,select')) return
    if (e.code === 'KeyP' && !e.repeat) return $('#pause').click()
    if (paused || replay) return
    if (moveKeys.includes(e.code)) {
      e.preventDefault()
      if (!e.repeat) {
        keys.add(e.code)
        direction()
      }
    } else if (keyMap[e.code] && sim.actions.includes(keyMap[e.code])) {
      e.preventDefault()
      if (!e.repeat) send('use', keyMap[e.code])
    } else if (e.code === 'KeyI' && !$('#bag').hidden && !e.repeat) inventory()
  }
  window.onkeyup = (e) => {
    if (keys.delete(e.code)) direction()
  }
  window.addEventListener('blur', release)
  document.onvisibilitychange = () => {
    if (document.hidden) {
      release()
      remember()
    }
  }
  window.addEventListener('pagehide', remember)
  refresh()
  remember()
  $('#loading').hidden = true
  let prev = performance.now(),
    acc = 0,
    lastSave = prev
  function loop(now) {
    const dt = Math.min(0.12, (now - prev) / 1000)
    prev = now
    if (!dialog.open && !paused && !document.hidden) {
      acc += dt
      while (acc >= 1 / hz) {
        acc -= 1 / hz
        if (replay) {
          if (!replay.step()) {
            paused = true
            palette()
            update()
            break
          }
        } else sim.step()
      }
    }
    if (sim.tick !== displayTick) {
      displayTick = sim.tick
      update()
    }
    if (now - lastSave > 1600) {
      remember()
      lastSave = now
    }
    world.draw(sim, paused || dialog.open ? 0 : dt)
    requestAnimationFrame(loop)
  }
  requestAnimationFrame(loop)
}
start().catch((error) => {
  console.error(error)
  $('#loading span').textContent = 'Unable to load Journey. Check WebGL and your connection.'
  $('#loading').append(button('Reload', () => location.reload()))
})
