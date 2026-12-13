/**
 * Short isolated gestures. The 16 kHz analysis path can smooth out a
 * sub-millisecond click differently depending on its sample alignment.
 * Keep 64 ms of squared energy at the input rate, with no signed PCM history.
 */
export class Transient {
  private power: Float32Array
  private slope: Float32Array
  private cursor = 0
  private last = 0
  private high = 0
  private decay: number
  private ms: number
  private end: number
  constructor(rate: number) {
    this.ms = rate / 1000
    this.decay = Math.exp((-2 * Math.PI * 150) / rate)
    this.power = new Float32Array(Math.ceil(rate * 0.064))
    this.slope = new Float32Array(this.power.length)
    this.end = this.power.length - Math.round(this.ms * 25)
  }
  push(x: number) {
    const diff = x - this.last
    this.last = x
    this.high = diff + this.decay * this.high
    this.power[this.cursor] = this.high * this.high
    this.slope[this.cursor] = diff * diff
    if (++this.cursor === this.power.length) this.cursor = 0
  }
  private sum(a: Float32Array, at: number, start: number, stop: number) {
    let s = 0
    const n = a.length
    let i = (at + start + n) % n
    for (let k = start; k < stop; k++) {
      s += a[i]
      if (++i === n) i = 0
    }
    return s
  }
  clear() {
    this.power.fill(0)
    this.slope.fill(0)
    this.last = this.high = 0
  }

  // Each 5 ms hop examines peaks with 25 ms of trailing context.
  private measure(sensitivity: number) {
    const ms = this.ms,
      raw = this.power,
      n = raw.length
    const stop = (this.cursor + n - Math.round(ms * 25)) % n
    const start = this.end
    this.end = stop
    if (ms < 32 || stop === start) return
    let top = 0,
      at = start
    for (let i = start; i !== stop; i = (i + 1) % n) {
      if (raw[i] > top) {
        at = i
        top = raw[i]
      }
    }
    const peak = 10 * Math.log10(top + 1e-12)
    if (peak < -39 - sensitivity) return
    const flank = Math.round(24 * ms),
      guard = Math.round(6 * ms)
    for (let k = 1; k <= flank; k++) {
      if (raw[(at + k) % n] > top || raw[(at - k + n) % n] >= top) return
    }
    const r = Math.round(ms * 2.5),
      c = Math.round(ms * 0.5)
    const pre = this.sum(raw, at, -flank, -guard) / (flank - guard)
    const tail = this.sum(raw, at, guard, flank) / (flank - guard)
    const bed = Math.max(pre, tail, 1e-12)
    const base = Math.min(pre, tail)
    const energy = this.sum(raw, at, -r, r + 1) - base * (2 * r + 1)
    if (energy <= 0) return
    const contrast = 10 * Math.log10(energy / ((2 * r + 1) * bed))
    const shape = (this.sum(raw, at, -c, c + 1) - base * (2 * c + 1)) / energy
    const width = energy / (top * ms) // equivalent duration in milliseconds
    const hp = this.slope
    const floor =
      Math.min(this.sum(hp, at, -flank, -guard), this.sum(hp, at, guard, flank)) / (flank - guard)
    const edges = this.sum(hp, at, -r, r + 1) - floor * (2 * r + 1)
    if (edges <= 0) return
    const sharpness = (edges / energy) * (ms / 48) ** 2
    const focus = (this.sum(hp, at, -c, c + 1) - floor * (2 * c + 1)) / edges
    const db = 10 * Math.log10(energy / (2 * r + 1))
    return {
      peak,
      db,
      contrast,
      width,
      shape,
      sharpness,
      focus,
      margin: peak - 10 * Math.log10(bed),
      balance: 10 * Math.log10((tail + 1e-12) / (pre + 1e-12)),
    }
  }

  detect(
    sensitivity: number,
    history: readonly { power: number; entropy: number; bass: number; treble: number }[],
  ) {
    const b = this.measure(sensitivity)
    if (!b || sensitivity === 0) return
    const { width, contrast, shape, focus, sharpness, margin, db } = b
    // Require both a prominent peak and a return to the local background.
    // Use a narrow decision region; less distinct gestures take the long path.
    if (sharpness < 0.1 || sharpness > 1.08 || margin < 18 || width < 0.085) return
    if (
      shape > 0.685 &&
      width < 0.33 &&
      ((contrast > 8 && focus > 0.69) ||
        // The derivative is noise-sensitive. In a steady room also require
        // the unfiltered envelope to concentrate in the central millisecond.
        (contrast > 3 &&
          shape > 0.75 &&
          focus > 0.5 &&
          shape + focus > 1.4 &&
          Math.abs(b.balance) < 1.5))
    )
      return { kind: 'snap' as const, db }
    const isolated =
      width > 0.295 &&
      width < 0.74 &&
      shape > 0.265 &&
      shape < 0.66 &&
      focus > 0.28 &&
      focus < 0.62 &&
      sharpness > (width < 0.5 ? 0.28 : 0.115) &&
      sharpness < 0.85 &&
      (contrast > 11 || (contrast > 6 && sharpness > 0.32 && Math.abs(b.balance) < 3.5))
    if (isolated && sharpness >= 0.45) return { kind: 'clap' as const, db }
    if (contrast < 6 || sharpness > 0.85 || shape > 0.67) return
    // A quiet clap can have a noisy derivative. Check the spectrum of the
    // attack itself, 25 ms back, before using the wider envelope limits.
    // Combine both sides of the peak so the 5 ms hop phase doesn't decide.
    let total = 0,
      entropy = 0,
      bass = 0,
      treble = 0
    for (let i = Math.max(0, history.length - 6); i < history.length - 2; i++) {
      const f = history[i]
      total += f.power
      entropy += f.power * f.entropy
      bass += f.power * f.bass
      treble += f.power * f.treble
    }
    // A snap can look wider when the highest sample shifts in the noise.
    // A less sharp, concentrated pulse needs a broadband attack as well.
    if (isolated && total && (shape < 0.48 || entropy > 0.75 * total))
      return { kind: 'clap' as const, db }
    if (!total || bass > 0.245 * total || entropy < 0.71 * total) return
    const spread =
      width > 0.4 && width < 0.96 && shape > 0.2 && shape < 0.49 && focus > 0.14 && focus < 0.73
    const brief =
      contrast > 8 && entropy > 0.8 * total && treble > 0.24 * total && sharpness < 0.32 && width < 0.26
    if (spread || brief) return { kind: 'clap' as const, db }
  }
}
