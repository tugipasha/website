// One hop = 5 ms. Keep only the detector's existing spectrum summaries.
interface Texture {
  db: number
  edge: number
  pitch: number
  treble: number
  entropy: number
}
const capacity = 64
export class Rustle {
  private frames: Texture[] = []
  private pointer = 0
  private sinceImpact = Infinity
  clear(accepted = false) {
    this.sinceImpact = accepted ? 0 : Infinity
    this.frames.length = this.pointer = 0
  }
  push(f: Texture) {
    this.sinceImpact++
    this.frames[this.pointer] = f
    this.pointer = (this.pointer + 1) % capacity
  }
  private ago(i: number) {
    return this.frames[(this.pointer + capacity - 1 - i) % capacity]
  }
  // Use the 220 ms BEFORE the onset. Its attack and room echo must not
  // count towards texture. Both recognition paths use the same rule.
  surrounds(age: number) {
    // Skip the attack plus a 10 ms guard before it.
    const start = age + 3
    const stop = Math.min(this.frames.length, start + 44)
    if (stop - start < 8) return false
    let edge = -100,
      body = -100,
      tonal = -100
    for (let i = Math.max(0, age - 6); i < start; i++) {
      const f = this.ago(i)
      edge = Math.max(edge, f.edge)
      body = Math.max(body, f.db)
      if (f.entropy < 0.5 && f.treble < 0.06) tonal = Math.max(tonal, f.db)
    }

    let count = 0,
      near = 0,
      voiced = 0,
      sum = 0,
      sum2 = 0,
      changes = 0,
      strong = 0
    let last = this.ago(start),
      hiss = 0,
      high = -100,
      background = -100,
      low = 0,
      quietest = 0
    for (let i = start; i < stop; i++) {
      const f = this.ago(i)
      if (i < start + 11) {
        quietest = Math.min(quietest, f.db)
        low = Math.min(low, f.edge)
        high = Math.max(high, f.edge)
        background = Math.max(background, f.db)
      }
      if (f.treble > 0.85 && f.edge > edge - 22) hiss++
      if (f.pitch > 0.64 && f.db > body - 26) voiced++
      // Look for a sequence of irregular, unvoiced high-frequency bursts.
      if (
        f.pitch < 0.62 &&
        f.entropy > 0.46 &&
        f.db > -89 &&
        f.edge > -88 &&
        (f.treble > 0.04 || f.edge > f.db - 7)
      ) {
        count++
        sum += f.edge
        sum2 += f.edge * f.edge
        if (i < start + 16) near++
        if (Math.abs(f.edge - last.edge) > 2.4) changes++
        if (f.edge > edge - 32 || f.db > body - 28) strong++
      }
      last = f
    }
    // Leave separate onsets above a fading echo alone for 750 ms after
    // a confirmed gesture. There is no extra delay or refractory period.
    if (this.sinceImpact < 150 && body > background + 10 && edge > high + 10) return false
    // Once the last 55 ms have returned to a steady background, a new
    // local onset is independent of an older rustle.
    if (high - low < 4.5 && background - quietest < 3.2 && body > background + 9 && edge > high + 6)
      return false
    if (body > background + 25 && edge > high + 25) return false
    // Protect the resonant attack of a finger snap.
    if (tonal > body - 4 && count < 24) return false
    if (hiss >= 4 && edge > body + 8) return true
    if (count < 6 || near < 1 || voiced > Math.max(7, count / 2)) return false
    // A steady fan has a broadband spectrum but a stable high-band level.
    const variance = sum2 / count - (sum / count) ** 2
    const uneven = variance > 5 && changes >= 2
    const dense =
      count >= 18 &&
      ((variance > 1.55 && changes >= 2) || (edge > body + 7 && variance > 1.1 && changes >= 4))
    return (uneven || dense) && strong >= 2
  }
}
