// Only the simulation and camera can request a frame. Audio processing stays
// live independently via AudioWorklet, even when the GL surface is at rest.
export function playback(
  draw: (dt: number) => boolean,
  report: (fps: number) => void,
  adjust: (slow: boolean) => void,
) {
  let pending: number | undefined
  let last = 0,
    elapsed = 0,
    frames = 0,
    slow = 0,
    stable = 0

  function next() {
    pending = requestAnimationFrame(frame)
  }

  function frame(now: number) {
    pending = undefined
    // Don't ask a high-refresh display to render the full shell 120-240
    // times a second. Keep the physics clock based on actual elapsed time.
    const delta = last ? now - last : 0
    if (last && delta < 10) {
      next()
      return
    }
    last = now
    const animated = draw(delta ? Math.min(0.12, delta / 1000) : 1 / 60)
    if (delta > 0) {
      elapsed += delta
      frames++
      if (delta > 23) slow++
    }
    if (elapsed >= 700) {
      report((frames * 1000) / elapsed)
      // A single GC pause or the first shader compile should not change
      // the pixel budget. Require a sustained pattern to resize the buffer.
      if (animated && slow > frames * 0.28) {
        adjust(true)
        stable = 0
      } else if (animated && slow <= 1 && (frames * 1000) / elapsed > 56) {
        if (++stable >= 7) {
          adjust(false)
          stable = 0
        }
      } else stable = 0
      frames = elapsed = slow = 0
    }
    if (animated) next()
    else {
      frames = elapsed = slow = last = 0
      report(0)
    }
  }
  function wake() {
    if (pending === undefined) next()
  }
  function stop() {
    if (pending !== undefined) cancelAnimationFrame(pending)
    pending = undefined
    frames = elapsed = slow = stable = last = 0
  }
  function visibility() {
    if (document.hidden) stop()
    else wake()
  }
  document.addEventListener('visibilitychange', visibility)
  return {
    wake,
    dispose() {
      stop()
      document.removeEventListener('visibilitychange', visibility)
    },
  }
}
