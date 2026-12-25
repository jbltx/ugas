// Simulation coordinates correspond to the 1254 px illustration. Physics here
// belongs to the host. Only the three speed ratios come from UGAS.
function gear(c, x, y, angle, fade) {
  c.save()
  c.translate(x, y)
  c.scale(1, 0.34)
  c.globalAlpha = fade
  const teeth = new Path2D()
  for (let i = 0; i < 72; i++) {
    const r = i % 4 < 2 ? 89 : 71
    const a = angle + (i * Math.PI) / 36
    teeth.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  teeth.closePath()
  teeth.moveTo(36, 0)
  teeth.arc(0, 0, 36, 0, Math.PI * 2, true)
  const shine = c.createLinearGradient(-83, 0, 83, 0)
  ;['#313132', '#eee', '#656568', '#fff', '#626264', '#bcbbbc', '#f4f4f2', '#48484b'].forEach((color, i) =>
    shine.addColorStop(i / 7, color),
  )
  c.fillStyle = '#000a'
  c.beginPath()
  c.ellipse(0, 4, 98, 91, 0, 0, 7)
  c.fill()
  c.fillStyle = '#333'
  c.strokeStyle = '#101010'
  c.lineWidth = 2
  for (let i = 0; i < 24; i++) {
    c.translate(0, -3)
    c.fillStyle = i === 23 ? shine : '#343434'
    c.fill(teeth)
    if (i === 23) {
      c.strokeStyle = '#ddd'
      c.stroke(teeth)
      c.beginPath()
      c.arc(0, 0, 54, 0, 7)
      c.strokeStyle = '#555'
      c.stroke()
    } else {
      c.fillStyle = shine
      c.globalAlpha = fade * 0.62
      c.fill(teeth)
      c.globalAlpha = fade
    }
  }
  c.restore()
}
function ball(c, x, y) {
  const chrome = c.createRadialGradient(x - 14, y - 19, 1, x, y, 37)
  ;['#fff', '#c5c9d1', '#535661', '#101114', '#050506', '#adabaa'].forEach((color, i) =>
    chrome.addColorStop(i / 5, color),
  )
  c.fillStyle = '#000a'
  c.beginPath()
  c.ellipse(x, y + 32, 44, 18, 0, 0, 7)
  c.fill()
  c.fillStyle = chrome
  c.beginPath()
  c.arc(x, y, 37, 0, 7)
  c.fill()
  c.strokeStyle = '#ff301e'
  c.lineWidth = 3
  c.beginPath()
  c.arc(x, y, 31, 1.9, 3.1)
  c.stroke()
}
export function animate(canvas, tick) {
  const c = canvas.getContext('2d')
  let x = 724,
    y = 913,
    dx = -0.79,
    dy = -0.61,
    belt = 0,
    track = 0
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let paused = motion.matches
  const button = document.querySelector('.pause')
  function showState() {
    button.classList.toggle('paused', paused)
    button.setAttribute('aria-label', paused ? 'Resume motion' : 'Pause motion')
  }
  showState()
  const bumpers = [
    [435, 750, 91],
    [668, 779, 92],
    [525, 844, 95],
    [298, 777, 48],
    [886, 803, 48],
  ]
  function roll(distance) {
    // Work in the table plane, foreshortened vertically by the camera.
    const steps = Math.ceil(distance / 4)
    for (let i = 0; i < steps; i++) {
      x += (dx * distance) / steps
      y += ((dy * distance) / steps) * 0.53
      if ((x < 260 && dx < 0) || (x > 925 && dx > 0)) dx *= -1
      if ((y < 710 && dy < 0) || (y > 936 && dy > 0)) dy *= -1
      for (const [bx, by, r] of bumpers) {
        const nx = x - bx,
          ny = (y - by) / 0.53
        const d2 = nx * nx + ny * ny
        const dot = dx * nx + dy * ny
        if (d2 < r * r && dot < 0) {
          dx -= (2 * dot * nx) / d2
          dy -= (2 * dot * ny) / d2
        }
      }
    }
  }
  function draw([racing, factory, arcade], dt) {
    c.clearRect(0, 0, 1254, 1254)
    roll(dt * 470 * arcade)
    ball(c, x, y)
    belt += dt * 108 * factory
    for (let i = 0; i < 3; i++) {
      const t = (belt + 90 + i * 245) % 735
      gear(c, 245 + t, 442 + t * 0.19, belt / 245 + i, Math.min(1, t / 55, (735 - t) / 55))
    }
    track += dt * 990 * racing
    c.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 15; i++) {
      const t = (track + i * 127) % 385
      const px = 1202 - t,
        py = 113 + ((i * 37) % 82) + t * 0.23
      const length = (24 + (i % 4) * 23) * racing
      const g = c.createLinearGradient(px, py, px + length, py - length * 0.23)
      g.addColorStop(0, i % 3 ? '#db1306' : '#f7cabb')
      g.addColorStop(1, '#d20a0000')
      c.globalAlpha = Math.min(t / 60, (385 - t) / 60, 1) * (racing === 2 ? 0.95 : 0.48)
      c.strokeStyle = g
      c.lineWidth = 1 + (i % 3)
      c.beginPath()
      c.moveTo(px, py)
      c.lineTo(px + length, py - length * 0.23)
      c.stroke()
    }
    c.globalAlpha = 1
    c.globalCompositeOperation = 'source-over'
  }
  let prev = performance.now(),
    visible = true
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
  }).observe(canvas)
  function frame(time) {
    const dt = Math.min(0.1, (time - prev) / 1000)
    prev = time
    const ratios = tick(Math.max(0, dt))
    if (!paused && visible) draw(ratios, dt)
    requestAnimationFrame(frame)
  }
  draw([1, 1, 1], 0)
  requestAnimationFrame(frame)
  return {
    toggle() {
      paused = !paused
      showState()
    },
  }
}
