import * as T from 'three'
import { mesh, finish, contact } from './materials.js'

// Gold-thread hems and the four-pointed seal follow the cloth as it bends.
function weave() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 768
  const c = canvas.getContext('2d')
  const red = c.createLinearGradient(0, 0, 0, 768)
  red.addColorStop(0, '#8f1d0a')
  red.addColorStop(0.24, '#ff5120')
  red.addColorStop(0.88, '#9d1c0b')
  red.addColorStop(1, '#40121a')
  c.fillStyle = red
  c.fillRect(0, 0, 256, 768)
  c.strokeStyle = '#ffc367'
  c.lineWidth = 4
  c.beginPath()
  c.moveTo(14, 0)
  c.lineTo(14, 733)
  c.lineTo(128, 610)
  c.lineTo(242, 733)
  c.lineTo(242, 0)
  c.stroke()
  c.translate(128, 255)
  c.scale(1, 1.5)
  c.rotate(Math.PI / 4)
  c.lineWidth = 9
  c.strokeRect(-49, -49, 98, 98)
  c.fillStyle = '#ffecab'
  c.fillRect(-21, -21, 42, 42)
  c.rotate(-Math.PI / 4)
  c.fillRect(-3, 90, 6, 82)
  c.fillRect(-3, -170, 6, 84)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}

export function banners(parent) {
  const brass = finish(0xf4b85b, 0.71, 0.27)
  const material = finish(0xffffff, 0.06, 0.91)
  material.side = T.DoubleSide
  material.map = weave()
  const flags = []
  for (const side of [-1, 1]) {
    const x = side * 3.22,
      z = -4.47
    const pole = new T.CylinderGeometry(0.037, 0.058, 4.21, 10)
    mesh(parent, pole, brass, x, 2.1, z)
    mesh(parent, new T.CylinderGeometry(0.12, 0.23, 0.55, 8), brass, x, 0.275, z)
    mesh(parent, new T.OctahedronGeometry(0.137), brass, x, 4.28, z).scale.y = 2
    mesh(parent, new T.CylinderGeometry(0.035, 0.035, 1.32, 10), brass, x, 3.96, z).rotation.z = Math.PI / 2
    contact(parent, x, 0.025, z, 1, 0.89)
    const geo = new T.PlaneGeometry(1, 1, 16, 32)
    const cloth = mesh(parent, geo, material, x, 3.96, z)
    flags.push((t) => {
      const pos = geo.attributes.position
      for (let i = 0; i < pos.count; i++) {
        const u = (i % 17) / 16 - 0.5,
          v = Math.floor(i / 17) / 32
        const wind = Math.sin(8 * v + side - 2.95 * t)
        const ripple = Math.cos(12 * u + 4 * v - 2 * t)
        const notch = Math.max(v - 0.81, 0) * (1 - 2 * Math.abs(u))
        pos.setXYZ(
          i,
          u + 0.47 * v * v * (wind * 0.5 + 1),
          -2.41 * (v - notch) + wind * v * 0.04,
          v * (0.41 + 0.18 * wind) + (0.028 + 0.076 * v) * ripple,
        )
      }
      geo.computeVertexNormals()
      pos.needsUpdate = true
    })
  }
  return (t) => flags.forEach((f) => f(t))
}
