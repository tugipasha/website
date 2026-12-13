import type { Kind, SoundEvent } from './events.ts'

// 5 ms hops, 16 kHz mono. Spectral analysis and pitch use different windows
// so a short impact is not smeared into the following syllable.
const HOP = 80
const N = 256
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const windowFn = Float32Array.from(
  { length: 2 * HOP },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (2 * HOP - 1)),
)
const twiddleR = Float32Array.from({ length: N / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / N))
const twiddleI = Float32Array.from({ length: N / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / N))
const rev = Uint8Array.from({ length: N }, (_, i) => {
  let r = 0
  for (let k = 0; k < 8; k++) {
    r = (r << 1) | (i & 1)
    i >>= 1
  }
  return r
})

interface Frame {
  db: number
  peak: number
  bass: number
  treble: number
  center: number
  entropy: number
  power: number
  pitch: number
}

export class Detector {
  private longFloor = -60
  private steadyFloor = -90
  get noiseDb() {
    return Math.max(this.longFloor, this.steadyFloor)
  }
  private onEvent: (event: SoundEvent) => void
  private ratio: number
  private acc = 0
  private weight = 0
  private last = 0
  private dc = 0
  private signal = new Float32Array(6 * HOP)
  private re = new Float32Array(N)
  private im = new Float32Array(N)
  private cursor = 5 * HOP
  private tick = 0
  private history: Frame[] = []
  private baseline: number[] = []
  private impulse: Frame[] = []
  private refractory = 0
  private voicedUntil = 0
  private lastImpact = -Infinity
  private ringingUntil = 0
  private tailLevel = 0
  private reporting = 0
  private active = 0

  constructor(sampleRate: number, onEvent: (event: SoundEvent) => void) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000) throw Error('Geçersiz örnekleme hızı')
    this.ratio = sampleRate / 16000
    this.onEvent = onEvent
  }

  process(samples: Float32Array) {
    // Area resampling, keeping the fractional remainder across chunk boundaries.
    for (let i = 0; i < samples.length; i++) {
      let left = 1
      const value = samples[i]
      while (this.weight + left >= this.ratio) {
        const n = this.ratio - this.weight
        const x = (this.acc + value * n) / this.ratio
        this.dc = x - this.last + 0.984 * this.dc
        this.last = x
        this.signal[this.cursor++] = this.dc
        if (this.cursor === this.signal.length) {
          this.analyse()
          this.signal.copyWithin(0, HOP)
          this.cursor -= HOP
        }
        left -= n
        this.weight = 0
        this.acc = 0
      }
      this.acc += value * left
      this.weight += left
    }
  }

  private spectrum() {
    const r = this.re,
      im = this.im
    im.fill(0)
    r.fill(0)
    for (let i = 0; i < 2 * HOP; i++) r[rev[i]] = windowFn[i] * this.signal[4 * HOP + i]
    for (let len = 2; len <= N; len *= 2) {
      const half = len >> 1
      for (let base = 0; base < N; base += len) {
        for (let k = 0; k < half; k++) {
          const t = (k * N) / len,
            a = base + k,
            b = a + half
          const x = twiddleR[t] * r[b] - twiddleI[t] * im[b]
          const y = twiddleR[t] * im[b] + twiddleI[t] * r[b]
          r[b] = r[a] - x
          im[b] = im[a] - y
          r[a] += x
          im[a] += y
        }
      }
    }
    let total = 1e-18,
      bass = 0,
      treble = 0,
      center = 0,
      plog = 0
    for (let k = 1; k < N / 2; k++) {
      const p = r[k] * r[k] + im[k] * im[k],
        f = (k * 16000) / N
      if (f < 500) bass += p
      if (f >= 3200) treble += p
      center += f * p
      total += p
      plog += p * Math.log(p + 1e-18)
    }
    return {
      power: total,
      bass: bass / total,
      treble: treble / total,
      center: center / total,
      entropy: (Math.log(total) - plog / total) / Math.log(N / 2),
    }
  }

  private periodicity() {
    // Normalized autocorrelation over 70–400 Hz.
    let best = 0
    const s = this.signal
    for (let lag = 40; lag <= 228; lag += 2) {
      let a = 0,
        b = 0,
        ab = 0
      for (let i = 232; i < s.length; i += 2) {
        const x = s[i],
          y = s[i - lag]
        a += x * x
        b += y * y
        ab += x * y
      }
      best = Math.max(best, (2 * ab) / (a + b + 1e-16))
    }
    return best
  }

  private emit(kind: Kind, db: number) {
    this.reporting = this.tick
    this.onEvent({ time: this.tick / 200, kind, db, level: clamp((db - this.noiseDb - 4) / 44, 0, 1) })
  }

  private analyse() {
    this.tick++
    let sum = 0,
      peak = 0
    for (let i = 5 * HOP; i < this.signal.length; i++) {
      const x = this.signal[i]
      sum += x * x
      peak = Math.max(peak, Math.abs(x))
    }
    const db = 10 * Math.log10(sum / HOP + 1e-10)
    this.baseline.push(db)
    if (this.baseline.length > 600) this.baseline.shift()
    if (this.tick % 20 === 0) {
      const recent = this.baseline.slice().sort((a, b) => a - b)
      const q = clamp(recent[Math.floor(recent.length * 0.17)], -82, -30)
      // A transition from digital silence to steady room sound should not
      // count as a sustained voice. Fast adaptation only for low modulation.
      const short = this.baseline.slice(-80).sort((a, b) => a - b)
      const stationary = short.length === 80 && short[71] - short[8] < 9 && short[40] < -15
      this.longFloor =
        this.tick <= 120 ? Math.min(-41, q) : this.longFloor + clamp(q - this.longFloor, -4, 1.2)
      this.steadyFloor = stationary ? short[16] : Math.max(-90, this.steadyFloor - 6)
    }
    const floor = Math.max(-61, this.noiseDb + 8)
    const frame = { db, peak, ...this.spectrum(), pitch: db > floor ? this.periodicity() : 0 }
    // Use a second onset test in upper bands so a low hum cannot hide a snap.
    const background = this.history.slice(-7, -1)
    const pre = Math.max(-80, ...background.map((f) => f.db))
    const high = (f: Frame) => f.db + 10 * Math.log10(0.00001 + f.treble)
    const hfRise = high(frame) - Math.max(-80, ...background.map(high))
    this.history.push(frame)
    if (this.history.length > 32) this.history.shift()
    this.active = db > floor ? this.active + 1 : Math.max(0, this.active - 3)

    const onset =
      db > Math.max(-39, this.noiseDb + 14) &&
      (db - pre > 10 || (hfRise > 16 && db - pre > 4 && frame.treble > 0.08))
    // Recenter on a stronger attack if a quiet handling noise arrived first.
    if (
      onset &&
      this.tick > this.refractory &&
      (!this.impulse.length ||
        (this.impulse.length >= 5 && db > Math.max(...this.impulse.map((f) => f.db)) + 8))
    ) {
      this.impulse = [frame]
      return
    }
    if (this.impulse.length) {
      this.impulse.push(frame)
      if (this.impulse.length < 18) return
      const group = this.impulse
      this.impulse = []
      const kind = this.impact(group)
      if (kind !== 'unknown') {
        this.emit(kind, Math.max(...group.map((f) => f.db)))
        this.active = 0
        this.lastImpact = this.tick
        this.ringingUntil = this.tick + (kind === 'clap' ? 300 : 40)
        this.tailLevel = Math.max(...group.slice(-4).map((f) => f.db))
        this.refractory = this.tick + (kind === 'clap' ? 50 : 3)
        this.voicedUntil = 0
        return
      }
    }
    if (this.tick - this.reporting < 8) return
    const recent = this.history.slice(-8)
    const rms = 10 * Math.log10(recent.reduce((p, f) => p + 10 ** (f.db / 10), 0) / recent.length)
    // A reverberant room can make a single clap hiss for well over a second.
    // An increase in energy releases the guard, as does a voiced syllable.
    if (rms > this.tailLevel + 5) this.ringingUntil = 0
    this.tailLevel = Math.min(this.tailLevel, rms)
    if (
      rms <= floor ||
      this.tick - this.lastImpact < 18 ||
      recent.every((f) => f.bass > 0.93 && f.center < 195)
    ) {
      this.emit('silence', rms)
      return
    }
    const nVoice = recent.filter(
      (f) => f.pitch > 0.6 && f.bass > 0.075 && f.center > 240 && f.bass < 0.93,
    ).length
    if (nVoice >= 3) this.voicedUntil = this.tick + 20
    const hiss = recent.filter((f) => f.entropy > 0.56 && f.center > 1100 && f.pitch < 0.48).length
    let kind: Kind = 'unknown'
    if (this.active >= 7 && rms > -51 && this.tick < this.voicedUntil) kind = 'speech'
    else if (this.active >= 15 && hiss >= 5 && rms < -23 && this.tick >= this.ringingUntil)
      kind = 'whisper'
    this.emit(kind, rms)
  }

  private impact(g: Frame[]): Kind {
    const maxDb = Math.max(...g.map((f) => f.db))
    const attack = g.findIndex((f) => f.db === maxDb)
    // A percussive attack can contain several near-equal peaks. Locate the
    // leading one; use RMS for the tail so a single reflection won't mask decay.
    const lead = g.findIndex((f) => f.db > maxDb - 4)
    const tail = 10 * Math.log10(g.slice(-4).reduce((a, f) => a + 10 ** (f.db / 10), 0) / 4)
    if (lead > 6 || attack > 9 || maxDb - tail < 6) return 'unknown'
    const loud = g.filter((f) => f.db > maxDb - 13)
    const frames = g.slice(0, Math.min(10, attack + loud.length + 3))
    let weight = 0,
      bass = 0,
      treble = 0,
      center = 0,
      entropy = 0
    for (const f of frames) {
      const w = f.power
      weight += w
      bass += w * f.bass
      treble += w * f.treble
      center += w * f.center
      entropy += w * f.entropy
    }
    bass /= weight
    treble /= weight
    center /= weight
    entropy /= weight
    const drop25 = maxDb - Math.max(...g.slice(attack + 5, attack + 9).map((f) => f.db))
    const ringing = g.slice(attack + 1, attack + 8).filter((f) => f.center > 2300 && f.db > maxDb - 14)
    // Finger snaps can couple a brief bass thud into a nearby microphone.
    // Look for an extremely short impulse or a higher resonant release.
    if (
      maxDb - tail > 15 &&
      maxDb > -29 &&
      ((loud.length <= 3 &&
        drop25 > 30 &&
        (treble > 0.01 || g.some((f) => f.center > 2400 && f.db > maxDb - 50))) ||
        (ringing.length >= 3 && entropy < 0.66 && bass > 0.18))
    )
      return 'snap'
    // A resonating desktop loses high frequencies rapidly after contact.
    const after = g.slice(attack + 3, attack + 10)
    const tailBass = after.reduce((a, f) => a + f.bass, 0) / after.length
    if (
      bass > 0.48 ||
      center < 800 ||
      (center < 1550 && ((treble < 0.07 && entropy < 0.74) || (tailBass > 0.48 && treble < 0.13)))
    ) {
      // Reject low-level rumble and clicks over a sustained low tone.
      if (maxDb < -30 || (bass > 0.7 && treble > 0.02) || (maxDb < -25 && entropy < 0.31))
        return 'unknown'
      return 'tap'
    }
    const voiced = g.filter((f) => f.pitch > 0.65 && f.db > maxDb - 16).length
    if (voiced >= 3 && bass > 0.18) return 'unknown'
    const peak = Math.max(...g.map((f) => f.peak))
    const bright = center > 2650 || treble > 0.32
    const brief = loud.length <= 5 || drop25 > 15
    if (
      bright &&
      (brief || entropy < 0.7 || ((center > 3100 || treble > 0.39 || bass > 0.25) && entropy < 0.85))
    )
      return 'snap'
    if (brief && center > 1750 && (drop25 > 23 || entropy < 0.66)) return 'snap'
    if (
      maxDb > -30 &&
      peak > 0.08 &&
      maxDb - this.noiseDb > 24 &&
      lead <= 4 &&
      maxDb - tail > 10 &&
      entropy > 0.6 &&
      center > 1150 &&
      bass < 0.39 &&
      treble > 0.05 &&
      loud.length >= 2 &&
      drop25 < 23 &&
      voiced < 3
    )
      return 'clap'
    return 'unknown'
  }
}
