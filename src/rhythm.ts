// Causal bass-drum tracker. The room estimator used by the speech classifier
// cannot estimate beat contrast in an already loud, compressed mix.
export class Rhythm {
  private filter = new Float64Array(4)
  private energy = 0
  private full = 0
  private recent: number[] = []
  private bed: number[] = []
  private hits: { tick: number; peak: number }[] = []
  private last = -1e6
  private period = 0
  private peak = -100
  private stress = 0
  private burst = -1e6
  private quiet = 0
  private now = 0
  get locked() {
    return this.period > 0 && this.now - this.last < Math.max(800, this.period * 10)
  }
  get bpm() {
    if (!this.locked) return 0
    const intervals = this.hits
      .slice(1)
      .map((x, i) => x.tick - this.hits[i].tick)
      .filter((t) => Math.abs(t - this.period) < this.period * 0.14)
    const mean = intervals.length ? intervals.reduce((a, b) => a + b) / intervals.length : this.period
    return Math.round(12000 / mean)
  }
  private get established() {
    return this.hits.length >= 4
  }
  // 80 new samples at 16 kHz per 5 ms timestep. Four cascaded poles
  // remove vocals and upper percussion. Keep phase across PCM packets.
  update(x: Float32Array, offset: number, tick: number, texture?: { surrounds(age: number): boolean }) {
    this.now = tick
    const z = this.filter
    for (let i = offset; i < x.length; i++) {
      const v = x[i]
      z[0] += 0.083 * (v - z[0])
      z[1] += 0.083 * (z[0] - z[1])
      z[2] += 0.083 * (z[1] - z[2])
      z[3] += 0.083 * (z[2] - z[3])
      this.energy += z[3] * z[3]
      this.full += v * v
    }
    if (tick % 4) return
    const sub = 10 * Math.log10(this.energy / 320 + 1e-10)
    const db = 10 * Math.log10(this.full / 320 + 1e-10)
    this.energy = this.full = 0
    this.bed.push(db)
    if (this.bed.length > 55) this.bed.shift()
    this.quiet = db < -54 ? this.quiet + 1 : 0
    if (this.quiet > 12 || tick - this.last > Math.max(800, this.period * 10)) {
      this.hits = []
      this.period = 0
      this.peak = -100
      this.stress = 0
    }
    const r = this.recent
    r.push(sub)
    if (r.length > 10) r.shift()
    if (r.length < 5) return
    const peak = r.at(-2)!
    // A strong vowel can repeat at a regular pace without being a bass drum.
    if (!this.locked && peak < this.bed.at(-2)! - 8) return
    const rise = peak - Math.min(...r.slice(0, -2))
    const gap = tick - this.last
    if (peak < -45 || peak < sub || peak <= r.at(-3)! || rise < (this.locked ? 9 : 14) || gap < 45)
      return
    if (this.hits.length && peak < this.peak - 5.8 && (gap < 640 || this.locked)) return
    if (this.locked && gap < this.period * 0.75) return
    // Quiet gaps between isolated thumps or clicks are not a musical bed.
    const continuous =
      this.bed.filter((v) => v > Math.max(-53, peak - 24)).length / this.bed.length > 0.77
    if (!continuous && this.hits.length) {
      this.hits = []
      this.period = 0
      this.peak = -100
      this.stress = 0
    }
    const wasLocked = this.locked
    const previousPeak = this.peak
    const returning = wasLocked && this.established && gap > this.period * 2.45 && continuous
    this.peak = Math.max(peak, this.peak - 1)
    this.last = tick
    this.hits.push({ tick, peak })
    if (this.hits.length > 10) this.hits.shift()
    const n = this.hits.length
    if (n < 3) return
    const prior = this.hits[n - 2].tick - this.hits[n - 3].tick
    if (!wasLocked && continuous && gap >= 53 && gap <= 184 && Math.abs(prior - gap) <= gap * 0.105) {
      // Rubbing fabric can also bump a microphone. If the background
      // is crinkling, require one more regular interval to confirm music.
      if (
        texture?.surrounds(0) &&
        (n < 4 || Math.abs(this.hits[n - 3].tick - this.hits[n - 4].tick - gap) > gap * 0.14)
      )
        return
      this.period = (prior + gap) / 2
    } else if (wasLocked && Math.abs(gap - this.period) < this.period * 0.14) {
      this.period += 0.2 * (gap - this.period)
    }
    if (!this.locked) return
    const level = Math.max(
      0.1,
      Math.min(1, ((rise - 6) / 21) * 0.72 + 0.28 * Math.min(1, (peak + 45) / 28)),
    )
    // Repeated accents progressively weaken the shell. A strong return after
    // a stop is an independent trigger. No file position or preset tempo.
    if (tick - this.burst > 1000) this.stress += Math.pow(level, 2) * 0.105
    const accent = rise > 18 && peak >= previousPeak - 2.5
    const fracture =
      this.established &&
      tick - this.burst > 1100 &&
      accent &&
      (returning || (this.stress >= 1 && (rise >= 22 || this.stress > 1.45)))
    if (fracture) {
      this.stress = 0
      this.burst = tick
    }
    return { kind: fracture ? ('drop' as const) : ('beat' as const), level, db: peak, time: tick / 200 }
  }
}
