import { MathUtils } from 'three'
import { minTilt, maxTilt, minZoom, maxZoom } from './framing.ts'
import type { studio } from './studio'

export function controls(
  canvas: HTMLCanvasElement,
  s: Awaited<ReturnType<typeof studio>>,
  tap: () => void,
  wake: () => void = () => {},
) {
  const pointers = new Map<number, [number, number]>()
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    roll = 0,
    drag = 0,
    prev = 0
  const current = [0, 0, 1, 0]
  function limit() {
    zoom = MathUtils.clamp(zoom, minZoom, maxZoom)
    pitch = MathUtils.clamp(pitch, minTilt(innerWidth / innerHeight, zoom), maxTilt)
  }
  const down = (e: PointerEvent) => {
    if (e.button !== 0 || pointers.size >= 2) return
    pointers.set(e.pointerId, [e.clientX, e.clientY])
    canvas.setPointerCapture(e.pointerId)
    prev = performance.now()
    drag = pointers.size > 1 ? 100 : 0
  }
  const move = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId)
    // Hovering controls or moving the mouse during a recording never moves the camera.
    if (!p) return
    const dx = e.clientX - p[0],
      dy = e.clientY - p[1]
    drag += Math.hypot(dx, dy)
    if (pointers.size === 2) {
      const other = Array.from(pointers.values()).find((v) => v !== p)!
      const ax = p[0] - other[0],
        ay = p[1] - other[1],
        bx = ax + dx,
        by = ay + dy
      const d = Math.hypot(ax, ay),
        next = Math.hypot(bx, by)
      if (d > 10 && next > 10) {
        zoom *= next / d
        roll += Math.atan2(ax * by - ay * bx, ax * bx + ay * by)
      }
    } else if (e.shiftKey) {
      roll += (dx * 2 * Math.PI) / innerWidth
    } else {
      // Drag along screen axes even after a half turn.
      const c = Math.cos(roll),
        a = Math.sin(roll)
      yaw -= ((dx * c + dy * a) * 3.65) / innerWidth
      pitch += ((dy * c - dx * a) * 2.1) / innerHeight
    }
    limit()
    wake()
    p[0] = e.clientX
    p[1] = e.clientY
  }
  const up = (e: PointerEvent) => {
    if (
      pointers.delete(e.pointerId) &&
      !pointers.size &&
      drag < 6 &&
      performance.now() - prev < 380 &&
      e.type === 'pointerup'
    )
      tap()
  }
  const wheel = (e: WheelEvent) => {
    e.preventDefault()
    wake()
    zoom *= Math.exp(-e.deltaY * 0.00065)
    limit()
  }
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerup', up)
  canvas.addEventListener('pointercancel', up)
  canvas.addEventListener('lostpointercapture', up)
  canvas.addEventListener('wheel', wheel, { passive: false })
  function resize() {
    s.resize()
    wake()
  }
  window.addEventListener('resize', resize)
  canvas.addEventListener('webglcontextrestored', resize)
  return {
    flip() {
      roll += Math.PI
      wake()
    },
    reset() {
      wake()
      pointers.clear()
      yaw = pitch = roll = 0
      zoom = 1
      // Take the shortest route home after multiple full rotations.
      for (const i of [0, 3]) current[i] = Math.atan2(Math.sin(current[i]), Math.cos(current[i]))
    },
    render(dt: number) {
      limit()
      const k = 1 - Math.exp(-dt * (pointers.size ? 24 : 16))
      const target = [yaw, pitch, zoom, roll]
      let moving = false
      for (let i = 0; i < 4; i++) {
        const delta = target[i] - current[i]
        if (Math.abs(delta) >= 0.0001) moving = true
        current[i] = Math.abs(delta) < 0.0001 ? target[i] : current[i] + delta * k
      }
      s.draw(current[0], current[1], current[2], current[3])
      return moving
    },
    dispose() {
      window.removeEventListener('resize', resize)
      canvas.removeEventListener('webglcontextrestored', resize)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', up)
      canvas.removeEventListener('lostpointercapture', up)
      canvas.removeEventListener('wheel', wheel)
    },
  }
}
