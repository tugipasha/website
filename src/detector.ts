import { Rustle } from './rustle.ts'
import { Voice } from './voice.ts'
export { idleCalibration, type Calibration } from './voice.ts'
import { ImpactProfile, describe } from './impacts.ts'
import { Transient } from './transient.ts'
import { Rhythm } from './rhythm.ts'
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
  edge: number
  edgePeak: number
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
  private rustle = new Rustle()
  private rhythm = new Rhythm()
  private transient: Transient
  private candidate?: { kind: 'snap' | 'clap'; db: number }
  private peaks = new Float32Array(200)
  private inputPeak = 0
  get peakDb() {
    return 20 * Math.log10(Math.max(1e-5, ...this.peaks))
  }
  get receiving() {
    return this.tick > 0
  }
  get bpm() {
    return this.rhythm.bpm
  }
  rawDb = -100
  smoothDb = -100
  private inputPower = 0
  private envelope = 0
  readonly voice = new Voice()
  get calibration() {
    return this.voice.calibration
  }
  get noiseDb() {
    return this.voice.noiseDb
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
  private impulse: Frame[] = []
  private refractory = 0
  private blockVoiceUntil = 0
  private reporting = 0

  constructor(sampleRate: number, onEvent: (event: SoundEvent) => void) {
    if (!Number.isFinite(sampleRate) || sampleRate < 8000) throw Error('Geçersiz örnekleme hızı')
    this.transient = new Transient(sampleRate)
    this.ratio = sampleRate / 16000
    this.onEvent = onEvent
  }

  readonly impacts = new ImpactProfile()
  restart(sampleRate: number) {
    const next = new Detector(sampleRate, this.onEvent)
    next.voice.copySettings(this.voice)
    next.impacts.copySettings(this.impacts)
    return next
  }
  get waitingForHit() {
    return this.impacts.waiting(this.tick)
  }
  trainImpacts() {
    if (this.voice.training) return
    this.rhythm = new Rhythm()
    this.resetGestures()
    this.impacts.start(this.tick)
  }
  calibrate() {
    this.impacts.cancel()
    this.cancelCalibration()
    this.voice.start()
  }
  cancelCalibration() {
    this.rhythm = new Rhythm()
    this.voice.cancel()
    this.history = []
    this.resetGestures()
  }

  resetGestures() {
    this.rustle.clear()
    this.transient.clear()
    this.peaks.fill(0)
    this.inputPeak = 0
    this.candidate = undefined
    this.impulse = []
    this.blockVoiceUntil = this.refractory = 0
  }

  process(samples: Float32Array) {
    // Area resampling, keeping the fractional remainder across chunk boundaries.
    for (let i = 0; i < samples.length; i++) {
      let left = 1
      const value = samples[i]
      this.transient.push(value)
      this.inputPeak = Math.max(this.inputPeak, Math.abs(value))
      while (this.weight + left >= this.ratio) {
        const n = this.ratio - this.weight
        this.inputPower += value * value * n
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
      this.inputPower += value * value * left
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
    // A quiet room raises SNR, not the strength of an impact. Use absolute
    // peak-window dBFS for the impulse, independent of the adaptive floor.
    const level =
      kind === 'clap'
        ? Math.max(0.26, (db + 45) / 45)
        : kind === 'snap'
          ? (db - this.noiseDb - 4) / 44
          : 0
    this.onEvent({ time: this.tick / 200, kind, db, level: clamp(level, 0, 1) })
  }

  private accept(kind: 'snap' | 'clap', db: number, early = false) {
    this.impulse = []
    this.candidate = undefined
    this.blockVoiceUntil = this.tick + (kind === 'clap' ? 32 : 12)
    this.refractory = this.tick + (kind === 'clap' ? 50 : 3) + (early ? 12 : 0)
    this.rustle.clear(true)
    this.emit(kind, db)
  }

  private analyse() {
    this.peaks[this.tick % this.peaks.length] = this.inputPeak
    this.inputPeak = 0
    this.tick++
    const power = this.inputPower / (HOP * this.ratio)
    this.inputPower = 0
    this.rawDb = 10 * Math.log10(power + 1e-10)
    const tau = power > this.envelope ? 0.025 : 0.16
    this.envelope += (power - this.envelope) * (1 - Math.exp(-0.005 / tau))
    this.smoothDb = 10 * Math.log10(this.envelope + 1e-10)
    let edgePower = 0,
      edgePeak = 0
    let sum = 0,
      peak = 0
    for (let i = 5 * HOP; i < this.signal.length; i++) {
      const x = this.signal[i]
      // Second difference isolates a click over a relatively smooth vowel.
      const delta = x - 2 * this.signal[i - 1] + this.signal[i - 2]
      edgePower += delta * delta
      edgePeak = Math.max(edgePeak, Math.abs(delta))
      sum += x * x
      peak = Math.max(peak, Math.abs(x))
    }
    const db = 10 * Math.log10(sum / HOP + 1e-10)
    const direct = this.transient.detect(this.impacts.sensitivity, this.history)
    if (this.voice.training) {
      this.voice.collect({ db, ...this.spectrum(), pitch: this.periodicity() })
      if (!this.voice.training) this.transient.clear()
      if (this.tick - this.reporting >= 4) this.emit('silence', db)
      return
    }
    const beat = this.impacts.active
      ? undefined
      : this.rhythm.update(this.signal, 5 * HOP, this.tick, this.rustle)
    if (this.rhythm.locked) {
      this.impulse = []
      this.candidate = undefined
      if (this.history.length) {
        this.history = []
        this.rustle.clear()
      }
      if (beat) {
        this.reporting = this.tick
        this.onEvent(beat)
      } else if (this.tick - this.reporting >= 8) {
        if (db < -54) this.emit('silence', db)
        else {
          const band = this.spectrum()
          const brightness = db + 10 * Math.log10(0.00001 + band.treble)
          this.reporting = this.tick
          this.onEvent({
            kind: 'music',
            db,
            level: clamp((brightness + 56) / 31, 0, 1),
            time: this.tick / 200,
          })
        }
      }
      return
    }
    this.voice.ambient(db, this.tick)
    const frame = {
      db,
      peak,
      edge: 10 * Math.log10(edgePower / HOP + 1e-10),
      edgePeak,
      ...this.spectrum(),
      pitch: db > this.noiseDb ? this.periodicity() : 0,
    }
    // Use a second onset test in upper bands so a low hum cannot hide a snap.
    const background = this.history.slice(-7, -1)
    const pre = Math.max(-80, ...background.map((f) => f.db))
    const high = (f: Frame) => f.db + 10 * Math.log10(0.00001 + f.treble)
    const hfRise = high(frame) - Math.max(-80, ...background.map(high))
    this.rustle.push(frame)
    this.history.push(frame)
    if (this.history.length > 32) this.history.shift()
    // On a bass-heavy input the broadband RMS can barely rise even though
    // the snap added a strong transient above 3.2 kHz.
    const sharp =
      db - pre > 10 ||
      (hfRise > 16 && db - pre > 4 && frame.treble > 0.08) ||
      (hfRise > 24 && db - pre > 1 && frame.treble > 0.3)
    const sensitivity = this.impacts.sensitivity
    const relief = Math.min(6, sensitivity / 3)
    const onset =
      sharp &&
      (db > Math.max(-39, this.noiseDb + 14) ||
        (db > Math.max(-57 - sensitivity, this.noiseDb + 12 - relief / 2) &&
          (this.impacts.active || this.impacts.ready || hfRise > 15 - relief)))
    // A click can be quieter than the speech beneath it. Give that band its
    // own onset test without increasing mic gain or lowering the voice gate.
    const edgeRise = frame.edge - Math.max(-92, ...background.map((f) => f.edge))
    const isolated =
      frame.edge > Math.max(-60 - sensitivity, this.noiseDb + 12 - relief / 2) &&
      (edgeRise > 12 || (frame.edge > db - 5 && edgeRise > 12 - relief))
    // A short snap can be masked in the 5 ms mean but visible in the peak.
    const edgePeakRise =
      20 * Math.log10((edgePeak + 1e-9) / Math.max(1e-5, ...background.map((f) => f.edgePeak)))
    const briefPeak =
      sensitivity > 0 &&
      edgePeakRise > 15 - relief &&
      frame.edge > Math.max(-58 - sensitivity, this.noiseDb + 8, db - 4) &&
      edgeRise > 4
    // The short path reports a peak from 25 ms (five hops) ago.
    if (direct && !this.impacts.active && this.tick > this.refractory && !this.rustle.surrounds(5)) {
      // Let a trained profile weigh in first if a long window is already open.
      if (this.impacts.ready && this.impulse.length) this.candidate = direct
      else {
        this.accept(direct.kind, direct.db, true)
        return
      }
    }
    // Recenter on a stronger attack if a quiet handling noise arrived first.
    if (
      (onset || isolated || briefPeak) &&
      this.tick > this.refractory &&
      (!this.impulse.length ||
        (!this.candidate &&
          this.impulse.length >= 5 &&
          (db > Math.max(...this.impulse.map((f) => f.db)) + 8 ||
            (isolated && frame.edge > Math.max(...this.impulse.map((f) => f.edge)) + 10))))
    ) {
      this.impulse = [frame]
    } else if (this.impulse.length) {
      this.impulse.push(frame)
      if (this.impulse.length >= 18) {
        const group = this.impulse
        this.impulse = []
        const h = describe(group)
        if (this.rustle.surrounds(group.length - 1)) {
          this.candidate = undefined
        } else if (this.impacts.active) {
          this.impacts.capture(h, this.tick, this.noiseDb)
          this.refractory = this.tick + 24
        } else {
          const candidate = this.candidate
          this.candidate = undefined
          const kind = this.impacts.match(h, this.noiseDb) ?? candidate?.kind ?? this.impact(group, h)
          if (kind !== 'unknown') {
            this.accept(kind, candidate?.db ?? h.db)
            return
          }
        }
      }
    }
    // The 90 ms impact decision must not starve the continuous level stream.
    if (this.tick - this.reporting < 3) return
    if (this.impacts.active) {
      this.emit('silence', db)
      return
    }
    const pending =
      this.impulse.length > 0 && this.impulse.filter((f) => f.pitch > 0.56 && f.center > 195).length < 4
    const { rms, level } = this.voice.follow(
      this.history,
      this.tick,
      this.tick < this.blockVoiceUntil || pending,
    )
    if (level > 0) {
      this.reporting = this.tick
      this.onEvent({ kind: 'speech', level, db: rms, time: this.tick / 200 })
    } else this.emit(rms < this.noiseDb + 6 ? 'silence' : 'unknown', rms)
  }

  private impact(g: Frame[], h = describe(g)): 'snap' | 'clap' | 'unknown' {
    const edge = Math.max(...g.map((f) => f.edge))
    const index = g.findIndex((f) => f.edge === edge)
    const top = g[index]
    const edgeCrest = 20 * Math.log10(top.edgePeak + 1e-10) - edge
    const edgeDrop = edge - Math.max(...g.slice(-5).map((f) => f.edge))
    const burst = g.slice(Math.max(0, index - 1), index + 3)
    // Integrate across the hop boundary. A single attack can be split over
    // two 5 ms packets, which otherwise inflates the apparent crest factor.
    const attackPower = burst.reduce((sum, f) => sum + 10 ** (f.edge / 10), 0)
    const burstPeak = Math.max(...burst.map((f) => f.edgePeak))
    const burstCrest = 10 * Math.log10((burstPeak ** 2 + 1e-12) / attackPower)
    const brightFrame = burst.reduce((a, b) => (a.treble * a.power > b.treble * b.power ? a : b))
    const peakDb = 20 * Math.log10(Math.max(...burst.map((f) => f.peak)) + 1e-10)
    const reference = this.voice.reference
    const sensitivity = this.impacts.sensitivity
    const relief = Math.min(6, sensitivity / 3)
    const peakSnr = peakDb - this.noiseDb
    // Reject sustained fricatives before the quiet-gesture shortcuts. The
    // onset of a spoken "ş" can look sharp in just one 5 ms window.
    // A voice gate can also cut a final consonant short. In that case a
    // pitched onset gives way to a bright hiss, well below the voice level.
    if (
      reference !== null &&
      h.db < reference - 10 &&
      h.pitched > 0 &&
      h.front.lo > 0.2 &&
      h.tail.hi > 0.72 &&
      h.tail.hi > h.front.hi + 0.24
    )
      return 'unknown'
    if (h.duration > 8 && h.front.hi > 0.7 && (h.tail.hi > 0.8 || edgeDrop < 11)) return 'unknown'
    if (h.duration > 8 && brightFrame.treble > 0.72 && (edgeCrest < 8 || edgeDrop < 7)) return 'unknown'
    // For isolated attacks, compare the high-band peak to the local room.
    // A short, peaky snap may be below the moving speech reference.
    const transient =
      index <= 4 &&
      h.pitched < 3 &&
      peakSnr > 21 &&
      edgeDrop > 12 - relief &&
      brightFrame.treble > 0.16 &&
      brightFrame.entropy > 0.65
    if (
      sensitivity > 0 &&
      peakDb < -25 &&
      transient &&
      h.front.hz > 2500 &&
      // Counting frames within 13 dB of the peak includes the entire room
      // at low SNR. Measure the sharp upper-band component separately.
      g.filter((f) => f.edge > edge - 5).length <= 3 &&
      (burstCrest > 13 || (burstCrest > 11 && edgeDrop < 18 && edge > top.db + 3)) &&
      peakDb > Math.max(-39 - sensitivity, (reference ?? -36) - sensitivity) &&
      h.crest > 10 &&
      h.decay > 6 &&
      edge > top.db + 0.5
    )
      return 'snap'

    // A snap is usually narrow and peaky. A clap may also be extremely
    // short, but covers a wider spectrum even when a bass rumble trails it.
    if (
      index <= 5 &&
      (edgeDrop > 32 ||
        (sensitivity > 0 &&
          edgeDrop > 32 - Math.min(18, sensitivity * 0.8) &&
          edge - this.noiseDb < 45 &&
          peakDb < -21 &&
          (h.crest < 12.4 || (burstCrest < 11.8 && brightFrame.treble > 0.65)) &&
          h.decay > 13 &&
          (reference !== null || brightFrame.treble > 0.54))) &&
      burstCrest < 12.6 &&
      brightFrame.treble > 0.38 &&
      brightFrame.entropy > 0.73 &&
      top.edge > top.db + 6.8 &&
      peakDb >
        Math.max(
          -40 - sensitivity,
          this.noiseDb + 29 - relief,
          reference === null ? -31 - sensitivity : reference + 10 - sensitivity,
        ) &&
      h.pitched < 3
    )
      return 'clap'
    // A weak mouth click can peak close to the RMS of the voice for just
    // one sample. Compare RMS to RMS too, unless the attack has a distinct
    // high-frequency component. Clear isolated peaks were checked above.
    if (
      reference !== null &&
      (peakDb < reference - 5 || (h.db < reference - 15 && h.front.hi < 0.2)) &&
      edge < reference - 10 &&
      (edgeDrop < 26 || brightFrame.treble < 0.16 || peakDb < reference - 12)
    )
      return 'unknown'
    const maxDb = Math.max(...g.map((f) => f.db))
    const attack = g.findIndex((f) => f.db === maxDb)
    // A percussive attack can contain several near-equal peaks. Locate the
    // leading one; use RMS for the tail so a single reflection won't mask decay.
    const lead = g.findIndex((f) => f.db > maxDb - 4)
    const tail = 10 * Math.log10(g.slice(-4).reduce((a, f) => a + 10 ** (f.db / 10), 0) / 4)
    const snr = maxDb - this.noiseDb
    // Use local high-band decay when the tail contains the next syllable.
    if (
      reference !== null &&
      index <= 5 &&
      edgeDrop > 14 &&
      edge > Math.max(-54, reference - 13, this.noiseDb + 18) &&
      top.db - edge < 5 &&
      h.pitched >= 3 &&
      (maxDb - tail < 8 || h.duration >= 9 || edgeDrop > 20)
    ) {
      const short = edge - Math.max(...g.slice(index + 3, index + 8).map((f) => f.edge))
      // A sustained vowel can dominate the bass estimate throughout the decay.
      // Allow it only when periodicity persists under a sharp high-band spike.
      const vowel =
        h.front.hz > 650 && h.pitched >= 6 && edgeDrop > 19 && short > 7 && top.db - edge < 4.5
      const clearTail = brightFrame.bass < 0.48 && h.tail.lo < 0.5 && short > 9
      if ((clearTail || vowel) && (top.pitch < 0.9 || burstCrest > 11 || vowel)) {
        if (
          brightFrame.entropy > (vowel ? 0.74 : 0.8) &&
          brightFrame.treble > 0.11 &&
          // Resampling can sharpen the high band alone. Require the whole
          // attack to be broad and dense before overriding its crest.
          (burstCrest < 9.2 ||
            (brightFrame.entropy > 0.85 &&
              peakDb > reference + 9 &&
              h.crest < 10 &&
              burstCrest < 12.5)) &&
          edgeDrop > 17 &&
          top.db > this.noiseDb + 24
        )
          return 'clap'
        if (edgeCrest > 8 && (burstCrest > 11 || brightFrame.entropy < 0.81 || h.crest > 11))
          return 'snap'
      }
    }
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
    // Start and tail are separate: a low-passed hand clap can have very
    // little treble while still having no sustained tabletop resonance.
    const quietHit =
      snr > 18 - relief &&
      maxDb > -61 - sensitivity &&
      edgeDrop > 9 - relief / 2 &&
      index <= 7 &&
      h.pitched < 3 &&
      peakDb > -47 - sensitivity
    const clear = snr > 21 - relief && (maxDb > -38 || quietHit) && h.pitched < 3
    if (
      clear &&
      h.front.lo < 0.08 &&
      h.tail.lo < 0.1 &&
      h.front.hz > 850 &&
      h.tail.hz > 800 &&
      h.duration >= 8 &&
      h.decay > 10 &&
      h.decay < 22 &&
      h.front.entropy > 0.44 &&
      h.crest > 5.5 &&
      h.crest < 11.5 &&
      h.front.hz < 1700 &&
      h.tail.hz < 1900 &&
      h.start <= 4
    )
      return 'clap'
    if (
      clear &&
      (maxDb > -30 || quietHit) &&
      h.duration <= 2 &&
      h.crest > 8 &&
      h.decay > 23 &&
      h.front.lo < 0.04 &&
      h.tail.lo < 0.04 &&
      h.front.hz > 1350 &&
      h.front.hz < 2500 &&
      h.tail.hz > 1250 &&
      h.tail.hz < h.front.hz &&
      h.front.entropy > 0.58 &&
      h.front.hi < 0.31 &&
      lead <= 3
    )
      return 'clap'
    if (
      clear &&
      h.front.entropy > 0.73 &&
      h.tail.lo < 0.24 &&
      h.front.hi > 0.08 &&
      h.duration <= 6 &&
      edgeCrest < 11.5 &&
      h.crest < 11.5 &&
      edgeDrop > 15 &&
      h.decay > 14 &&
      brightFrame.entropy > 0.8
    )
      return 'clap'
    // A single sharp, high-crest click often has a much lower RMS than a
    // clap. Evaluate its upper-band attack relative to the ambient bed.
    const click =
      h.duration <= 7 &&
      h.decay > 10 &&
      h.crest > 9 &&
      h.front.hz > 1950 &&
      (h.front.hi > 0.08 || (h.front.lo < 0.12 && h.front.entropy < 0.7))
    if (
      click &&
      (h.front.hz > 2600 || h.front.entropy < 0.79 || h.tail.hz > 2300) &&
      snr > 14 &&
      (maxDb > -55 || quietHit) &&
      h.pitched <= 2
    )
      return 'snap'
    // A short low thud from the palm followed by a narrow, higher finger resonance.
    if (
      h.duration <= 6 &&
      h.decay > 14 &&
      g.slice(0, attack).some((f) => f.bass > 0.82 && f.db > maxDb - 14) &&
      g.slice(attack, attack + 4).some((f) => f.center > 1800 && f.bass < 0.15 && f.entropy < 0.6) &&
      h.tail.hz > 1300 &&
      h.tail.lo < 0.4 &&
      snr > 17
    )
      return 'snap'
    if (maxDb < -39 && !this.impacts.ready && !quietHit) return 'unknown'
    // Finger snaps can couple a brief bass thud into a nearby microphone.
    // Look for an extremely short impulse or a higher resonant release.
    if (
      maxDb - tail > 15 &&
      (maxDb > -29 || (maxDb > -29 - sensitivity && h.crest > 7 && h.front.hz > 850)) &&
      ((loud.length <= 3 &&
        drop25 > 30 &&
        (treble > 0.01 || g.some((f) => f.center > 2400 && f.db > maxDb - 50))) ||
        (ringing.length >= 3 && entropy < 0.66 && bass > 0.18))
    )
      return 'snap'
    // A resonating desktop loses high frequencies rapidly after contact.
    const after = g.slice(attack + 3, attack + 10)
    const tailBass = after.reduce((a, f) => a + f.bass, 0) / after.length
    // Prefer a broad, noise-like attack over the bass heuristic only
    // if the release also stays broadband.
    if (
      clear &&
      h.front.entropy > 0.73 &&
      h.tail.entropy > 0.67 &&
      h.front.hi > 0.06 &&
      h.tail.hi > 0.055 &&
      // In a quiet snap the tail can already be room noise. Its extra
      // treble must not turn a narrow, bright click into a broadband clap.
      !(h.duration <= 3 && h.front.hz > 2600 && h.tail.hi > 2 * h.front.hi) &&
      h.tail.lo < 0.32 &&
      h.front.hz > 1050 &&
      (h.duration >= 2 || (h.front.entropy > 0.8 && h.decay > 20 && h.crest < 9)) &&
      h.decay > 10 &&
      h.crest < 10.4 &&
      lead <= 4 &&
      h.front.hz < 3600
    )
      return 'clap'
    if (
      bass > 0.48 ||
      center < 800 ||
      (center < 1550 && ((treble < 0.07 && entropy < 0.74) || (tailBass > 0.48 && treble < 0.13)))
    ) {
      return 'unknown'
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
      // On quiet inputs, noise in the tail can mimic a broadband clap.
      // Require a broad leading edge before relaxing the absolute limit.
      (maxDb > -30 || (brightFrame.treble > 0.08 && brightFrame.entropy > 0.7)) &&
      maxDb > -30 - sensitivity &&
      peak > 0.08 * 10 ** (-sensitivity / 20) &&
      maxDb - this.noiseDb > 24 - relief &&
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
