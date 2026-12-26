import { passReplay } from './scenes/pass-replay.js'
import { impactTime } from './scenes/motion.js'

// A sampled frame and its inputs always change together, including when seeking.
// Keep the last command visible after release, with orange reserved for active inputs.
export function inputStrip(stage) {
  const bar = document.createElement('div')
  bar.className = 'input-strip'
  bar.innerHTML = '<span></span><div></div><strong></strong>'
  stage.after(bar)
  const [source, keys, result] = bar.children
  let previous
  return ({ label, buttons, value }) => {
    if (source.textContent !== label) source.textContent = label
    if (result.textContent !== value) result.textContent = value
    if (previous?.length !== buttons.length) {
      previous = null
      keys.replaceChildren(...buttons.map(() => document.createElement('kbd')))
    }
    buttons.forEach(([name, active], i) => {
      const key = keys.children[i]
      if (key.textContent !== name) key.textContent = name
      if (!previous || previous[i][1] !== active || previous[i][0] !== name) {
        key.classList.toggle('pressed', active)
        key.setAttribute('aria-label', name + (active ? ' active' : ''))
      }
    })
    previous = buttons
  }
}

export function dashInput(t, health, key) {
  return {
    buttons: [[key, t < 0.26]],
    value: t < impactTime ? 'Health 40 / 40' : 'Health 40 → ' + health,
  }
}

const names = { w: 'W', a: 'A', s: 'S', d: 'D', shift: 'Shift' }
export function driveInput({ mud, grip, keys }, labels = names) {
  return {
    buttons: Object.keys(names).map((key) => [labels[key] || names[key], keys.has(key)]),
    value: (mud ? 'Mud' : 'Asphalt') + ' · Grip ' + grip.toFixed(2),
  }
}

export function gemInput(cells, event, active = false) {
  return {
    buttons: cells.map((i) => ['ABCDEF'[i % 6] + (1 + Math.floor(i / 6)), active]),
    value: event
      ? '×' + event.combo + ' combo · ×' + event.factor + ' chain · +' + event.points
      : 'Swap gems',
  }
}

export function orderInput({ order, start, ready }, time) {
  const pulse = passReplay(ready).pulses.find((p) => time >= p.at && time < p.at + 0.85)
  const actions = order === 'build' ? ['Build', 'Train'] : ['Train', 'Build']
  return {
    buttons: actions.map((key) => [key + ' ' + start[key] + 's', time >= start[key] && time < ready[key]]),
    value: pulse
      ? 'Area effect · ' + pulse.marked.length + ' marked'
      : actions
          .map((key) => {
            const unit = key === 'Build' ? 'Turret' : 'Unit'
            if (time < start[key]) return unit + ' queued'
            if (time >= ready[key]) return unit + ' ready'
            return unit + ' ' + Math.ceil(ready[key] - time) + 's'
          })
          .join(' · '),
  }
}
