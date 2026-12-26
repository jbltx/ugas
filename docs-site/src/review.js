import { driveReplay } from './drive.js'
import { inputStrip, dashInput, driveInput, gemInput, orderInput } from './inputs.js'
import { mount } from './stages.js'
import { cascade, dash, defense, swap } from './scenarios.js'
import { dropDistances, dashDuration } from './scenes/motion.js'

// Review frames are sampled by time, so a reviewer can rewind to the exact pose.
// The playable demos own the input loop and all changes to gameplay state.
const results = { 20: dash(20), 40: dash(40) }
const records = { build: defense('build'), train: defense('train') }
const matches = cascade()
function crystals(t) {
  if (t < 0.17) return { cells: matches[0].cells, swap: [1, 7], progress: t / 0.17 }
  const index = Math.min(Math.floor(t), 2)
  const current = matches[index]
  const elapsed = t - index
  if (index < 2 && elapsed > 0.54) {
    // The second swap follows the first collapse. Undo it until its animation begins.
    const cells = matches[index + 1].cells.slice()
    if (index === 0) {
      if (elapsed > 0.83) return { cells, swap: [15, 21], progress: (elapsed - 0.83) / 0.17 }
      swap(cells, 15, 21)
    }
    return { cells, fall: dropDistances(current.hits), progress: Math.min(1, (elapsed - 0.54) / 0.29) }
  }
  return current
}
const scenes = [
  {
    id: 'action',
    title: 'Phase Dash',
    art: 'arena',
    ratio: '3',
    pose: 0,
    end: dashDuration,
    caption: 'GE_DashHit applies once at contact. Change the damage and watch the eyebot’s remaining Health.',
    moments: [
      ['Dash', 0.84],
      ['Impact', 0.92],
      ['Knockout', 1.22, 40],
      ['40 damage', dashDuration, 40],
      ['20 damage', dashDuration, 20],
    ],
    input: (t, state) => {
      const input = dashInput(t, state.health, 'Space')
      return { ...input, value: state.damage + ' damage · ' + input.value }
    },
    frame: (t, damage = 40) => ({ t, damage, health: results[damage] }),
  },
  {
    id: 'racing',
    title: 'Red Mesa',
    art: 'rally',
    ratio: '9 / 5',
    pose: 0,
    end: 8,
    caption:
      'Sport tires multiply grip by 1.10. Mud multiplies it by 0.40. Compare the rear slide on mud with the sharper turn on asphalt.',
    moments: [
      ['Mud drift', 0.94],
      ['Brake', 4.31],
      ['Asphalt drift', 5.25],
    ],
    frame: driveReplay(),
    input: (_, state) => driveInput(state),
  },
  {
    id: 'puzzle',
    title: 'Gem Grove',
    art: 'board',
    ratio: '3 / 2',
    pose: 2,
    end: 2,
    frame: crystals,
    caption: 'The second swap keeps the combo alive. The falling gems trigger a cascade worth 600 points.',
    moments: [
      ['First swap', 0.24],
      ['Second swap', 1.17],
      ['Cascade', 2],
    ],
    input: (t) =>
      gemInput(
        t < 0.83 ? [1, 7] : [15, 21],
        t < 0.17 ? null : matches[Math.floor(t)],
        t < 0.17 || (t >= 0.83 && t < 1),
      ),
  },
  {
    id: 'strategy',
    title: 'Iron Pass',
    art: 'fort',
    ratio: '1856 / 832',
    pose: 25,
    end: 40,
    caption:
      'Income and cooldowns decide which defenses are ready. Compare both orders at 32 seconds or watch units enter the marked area.',
    moments: [
      ['Approach', 25.47],
      ['Exit ramp', 30.76, 'build'],
      ['Build first · 32s', 32, 'build'],
      ['Train first · 32s', 32, 'train'],
    ],
    input: (time, state) => orderInput(state, time),
    frame: (time, order = 'build') => ({ ...records[order], time }),
  },
]
const root = document.documentElement
function palette(mode) {
  root.dataset.theme = mode
  for (const button of document.querySelectorAll('[data-mode]'))
    button.setAttribute('aria-pressed', button.dataset.mode === mode)
  for (const { id, art } of scenes) {
    const link = document.querySelector('#' + id + ' .original')
    link.href = link.firstElementChild.src = 'assets/' + art + (mode === 'dark' ? '-noire' : '') + '.webp'
  }
}
function section({ id, title, ratio, end, caption }, index) {
  const section = document.querySelector('template').content.firstElementChild.cloneNode(true)
  section.id = id
  section.style.setProperty('--ratio', ratio)
  section.querySelector('small').textContent = '0' + (index + 1)
  section.querySelector('h2').append(title)
  section.querySelector('.caption').textContent = caption
  section.querySelector('img').alt = title + ' approved artwork'
  section.querySelector('canvas').setAttribute('aria-label', title + ' live render')
  section.querySelector('input').setAttribute('aria-label', title + ' time in seconds')
  section.querySelector('input').max = end
  const game = section.querySelector('.game')
  game.href = './?play=' + id + '#' + id
  game.setAttribute('aria-label', 'Play ' + title)
  const link = document.createElement('a')
  link.href = 'review/#' + id
  link.textContent = title
  document.querySelector('nav').append(link)
  document.querySelector('main').append(section)
  return section
}
async function player(el, { id, pose, end, frame, input, moments }) {
  const status = el.querySelector('[role=status]')
  try {
    const view = await mount(el.querySelector('.stage'), id)
    const showInput = inputStrip(el.querySelector('.stage'))
    const time = el.querySelector('input')
    const output = el.querySelector('output')
    const play = el.querySelector('.play')
    const game = el.querySelector('.game')
    let animation, variant
    for (const [name, at, choice] of moments) {
      const button = document.createElement('button')
      button.textContent = name
      button.onclick = () => {
        pause()
        if (choice !== undefined) variant = choice
        draw(at)
      }
      el.querySelector('.moments').append(button)
    }
    function draw(t, dt = 0) {
      time.value = t
      output.textContent = t.toFixed(2) + ' s'
      const state = frame(t, variant)
      view.draw(state, dt)
      showInput({ label: 'Replay inputs', ...input(t, state) })
      // An explicit play link carries only the choices needed to reconstruct
      // the scene. The demo creates its own runtime and owns all future input.
      if (id === 'action') game.href = './?play=action&damage=' + state.damage + '#action'
      if (id === 'racing') game.href = './?play=racing&at=' + time.value + '#racing'
      if (id === 'strategy')
        game.href = './?play=strategy&at=' + time.value + '&order=' + state.order + '#strategy'
    }
    function pause() {
      cancelAnimationFrame(animation)
      animation = null
      play.textContent = 'Play'
    }
    play.onclick = () => {
      if (animation) return pause()
      play.textContent = 'Pause'
      let last = performance.now()
      let t = +time.value >= end ? 0 : +time.value
      function tick(now) {
        const dt = Math.max(0, Math.min(0.1, (now - last) / 1000))
        t = Math.min(end, t + dt)
        last = now
        draw(t, dt)
        if (t >= end) pause()
        else animation = requestAnimationFrame(tick)
      }
      tick(last)
    }
    time.oninput = () => {
      pause()
      draw(+time.value)
    }
    el.querySelector('.reset').onclick = () => {
      pause()
      variant = undefined
      draw(pose)
    }
    draw(pose)
    status.textContent = ''
    el.querySelector('fieldset').disabled = false
  } catch (error) {
    console.error(error)
    status.textContent = 'Unable to load the scene. Check WebGL 2 and reload.'
  }
}
const sections = scenes.map(section)
let initial = 'light'
try {
  const theme = localStorage.getItem('ugas.theme')
  if (theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches))
    initial = 'dark'
} catch {}
palette(initial)
for (const button of document.querySelectorAll('[data-mode]'))
  button.onclick = () => {
    palette(button.dataset.mode)
    try {
      localStorage.setItem('ugas.theme', button.dataset.mode)
    } catch {}
  }
sections.forEach((el, i) => player(el, scenes[i]))
