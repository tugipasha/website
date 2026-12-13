import { ImpactProfile, describe } from './impacts.ts'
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
  db: number
  peak: number
  bass: number
  treble: number
  center: number
  entropy: number
  power: number
  pitch: number
}

export interface Calibration {
  phase: 'idle' | 'silence' | 'whisper' | 'done' | 'failed'
  progress: number
  noiseDb: number | null
  whisperDb: number | null
  snrDb: number | null
}

export const idleCalibration: Readonly<Calibration> = Object.freeze({
  phase: 'idle',
  progress: 0,
  noiseDb: null,
  whisperDb: null,
  snrDb: null,
})

function isBreathy(frame: Frame) {
  // Unvoiced breath has formants. A flat band of electronic hiss does not.
  return (
    frame.entropy > 0.5 &&
    frame.entropy < 0.89 &&
    frame.center > 1050 &&
    frame.center < 5800 &&
    frame.pitch < 0.52
  )
}

export class Detector {
  private rhythm = new Rhythm()
  get bpm() {
    return this.rhythm.bpm
  }
  rawDb = -100
  smoothDb = -100
  private inputPower = 0
  private envelope = 0
  private measured: Calibration = idleCalibration
  private samplesDb: number[] = []
  private calibrationTicks = 0
  private holdFloorUntil = 0
  private breathUntil = 0
  get calibration(): Readonly<Calibration> {
    return this.measured
  }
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

  readonly impacts = new ImpactProfile()
  get waitingForHit() {
    return this.impacts.waiting(this.tick)
  }
  trainImpacts() {
    if (this.measured.phase === 'whisper' || this.measured.phase === 'silence') return
    this.rhythm = new Rhythm()
    this.impulse = []
    this.refractory = 0
    this.impacts.start(this.tick)
  }
  calibrate() {
    this.impacts.cancel()
    this.cancelCalibration()
    this.measured = { ...idleCalibration, phase: 'silence' }
  }

  cancelCalibration() {
    this.rhythm = new Rhythm()
    this.measured = idleCalibration
    this.samplesDb = []
    this.calibrationTicks = 0
    this.breathUntil = this.holdFloorUntil = 0
    this.impulse = []
    this.active = this.voicedUntil = this.refractory = this.ringingUntil = 0
  }

  private sampleCalibration(frame: Frame) {
    const state = this.measured
    const quiet = state.phase === 'silence'
    const duration = quiet ? 400 : 500
    state.progress = ++this.calibrationTicks / duration
    // Discard the click at phase start and any initial mic startup transient.
    if (this.calibrationTicks > 30 && (quiet || isBreathy(frame))) this.samplesDb.push(frame.db)
    if (this.tick - this.reporting >= 8) this.emit('silence', frame.db)
    if (this.calibrationTicks < duration) return

    const samples = this.samplesDb.sort((a, b) => a - b)
    this.samplesDb = []
    this.calibrationTicks = 0
    if (quiet) {
      const floor = samples[Math.floor(samples.length * 0.5)]
      state.noiseDb = floor
      this.steadyFloor = this.longFloor = floor
      this.baseline = samples
      state.phase = 'whisper'
      state.progress = 0
      return
    }
    const floor = state.noiseDb!
    // Estimate signal power by subtracting ambient power from a representative
    // active frame. An inactive or indistinguishable input has no valid SNR.
    const voice = samples.length >= 24 ? samples[Math.floor(samples.length * 0.75)] : null
    state.whisperDb = voice
    const excess = voice === null ? 0 : 10 ** ((voice - floor) / 10) - 1
    state.snrDb = excess > 0 ? 10 * Math.log10(excess) : null
    state.phase =
      voice !== null &&
      voice > -84 &&
      voice < -23 &&
      state.snrDb !== null &&
      state.snrDb >= 3 &&
      samples.filter((v) => v > floor + 3).length >= 24
        ? 'done'
        : 'failed'
    this.history = []
    this.holdFloorUntil = this.tick + 60
  }

  process(samples: Float32Array) {
    // Area resampling, keeping the fractional remainder across chunk boundaries.
    for (let i = 0; i < samples.length; i++) {
      let left = 1
      const value = samples[i]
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
        ? (db + 36) / 36
        : kind === 'whisper'
          ? (db + 80) / 55
          : (db - this.noiseDb - 4) / 44
    this.onEvent({ time: this.tick / 200, kind, db, level: clamp(level, 0, 1) })
  }

  private analyse() {
    this.tick++
    const power = this.inputPower / (HOP * this.ratio)
    this.inputPower = 0
    this.rawDb = 10 * Math.log10(power + 1e-10)
    const tau = power > this.envelope ? 0.025 : 0.16
    this.envelope += (power - this.envelope) * (1 - Math.exp(-0.005 / tau))
    this.smoothDb = 10 * Math.log10(this.envelope + 1e-10)
    let sum = 0,
      peak = 0
    for (let i = 5 * HOP; i < this.signal.length; i++) {
      const x = this.signal[i]
      sum += x * x
      peak = Math.max(peak, Math.abs(x))
    }
    const db = 10 * Math.log10(sum / HOP + 1e-10)
    if (this.measured.phase === 'silence' || this.measured.phase === 'whisper') {
      this.sampleCalibration({ db, peak, ...this.spectrum(), pitch: this.periodicity() })
      return
    }
    const playing = this.rhythm.locked
    const beat = this.impacts.active ? undefined : this.rhythm.update(this.signal, 5 * HOP, this.tick)
    if (playing && !this.rhythm.locked) {
      this.baseline = []
      this.steadyFloor = -90
      this.longFloor = this.measured.noiseDb ?? clamp(db, -82, -52)
      this.voicedUntil = this.ringingUntil = 0
    }
    if (this.rhythm.locked) {
      this.impulse = []
      this.history = []
      this.active = 0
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
    // Do not promote an ongoing whisper to room noise after 400 ms.
    const learning = this.tick >= this.holdFloorUntil
    if (learning) this.baseline.push(db)
    if (this.baseline.length > 600) this.baseline.shift()
    if (learning && this.tick % 20 === 0) {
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
    const calibrated = this.measured.phase === 'done'
    const margin = calibrated ? clamp(this.measured.snrDb! * 0.4, 3, 5) : 6
    const softFloor = Math.max(calibrated ? -86 : -80, this.noiseDb + margin)
    const frame = { db, peak, ...this.spectrum(), pitch: db > softFloor - 3 ? this.periodicity() : 0 }
    // Use a second onset test in upper bands so a low hum cannot hide a snap.
    const background = this.history.slice(-7, -1)
    const pre = Math.max(-80, ...background.map((f) => f.db))
    const high = (f: Frame) => f.db + 10 * Math.log10(0.00001 + f.treble)
    const hfRise = high(frame) - Math.max(-80, ...background.map(high))
    this.history.push(frame)
    if (this.history.length > 32) this.history.shift()
    this.active = db > floor ? this.active + 1 : Math.max(0, this.active - 3)

    // On a bass-heavy input the broadband RMS can barely rise even though
    // the snap added a strong transient above 3.2 kHz.
    const sharp =
      db - pre > 10 ||
      (hfRise > 16 && db - pre > 4 && frame.treble > 0.08) ||
      (hfRise > 24 && db - pre > 1 && frame.treble > 0.3)
    const onset =
      sharp &&
      (db > Math.max(-39, this.noiseDb + 14) ||
        (db > Math.max(-57, this.noiseDb + 12) &&
          (this.impacts.active || this.impacts.ready || hfRise > 15)))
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
      const h = describe(group)
      if (this.impacts.active) {
        this.impacts.capture(h, this.tick, this.noiseDb)
        this.refractory = this.tick + 24
        this.ringingUntil = this.tick + 40
        this.emit('silence', db)
        return
      }
      const kind = this.impacts.match(h, this.noiseDb) ?? this.impact(group, h)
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
    if (this.impacts.active) {
      this.emit('silence', db)
      return
    }
    const recent = this.history.slice(-8)
    const rms = 10 * Math.log10(recent.reduce((p, f) => p + 10 ** (f.db / 10), 0) / recent.length)
    // A reverberant room can make a single clap hiss for well over a second.
    // An increase in energy releases the guard, as does a voiced syllable.
    if (rms > this.tailLevel + 5) this.ringingUntil = 0
    this.tailLevel = Math.min(this.tailLevel, rms)
    const airy = recent.filter((f) => isBreathy(f) && f.db > softFloor - 3).length
    // Release a continuing breath at a lower threshold, but reject an
    // isolated sibilant, room hiss or the unvoiced tail of a voiced syllable.
    const continuing = this.tick < this.breathUntil
    const center = recent.reduce((sum, f) => sum + f.center, 0) / recent.length
    const meanDb = recent.reduce((sum, f) => sum + f.db, 0) / recent.length
    const variance = recent.reduce((sum, f) => sum + (f.db - meanDb) ** 2, 0) / recent.length
    const entropy = recent.reduce((sum, f) => sum + f.entropy, 0) / recent.length
    const bass = recent.reduce((sum, f) => sum + f.bass, 0) / recent.length
    // Distinguish a changing, formant-shaped breath from constant coloured
    // room noise. Renew the grace interval only on fresh articulation.
    const breathStart =
      center > (rms < -65 && !calibrated ? 1750 : 1350) &&
      center < 5100 &&
      bass < 0.16 &&
      (entropy < 0.75 || (entropy < 0.85 && variance > 2.5))
    // A short sibilant can sit at either side of a 40 ms event boundary.
    // Accumulate evidence in a sliding 80 ms window with a changing high band.
    const hiss = this.history.slice(-16)
    const airyHigh = hiss.filter(
      (f) =>
        f.treble > 0.42 &&
        f.bass < 0.16 &&
        f.pitch < 0.45 &&
        f.entropy < 0.895 &&
        f.center > 2800 &&
        f.db > softFloor - 1,
    )
    const articulate =
      rms < -52 &&
      (this.voicedUntil === 0 || this.tick > this.voicedUntil + 60) &&
      airyHigh.length >= 6 &&
      hiss.length >= 12 &&
      Math.max(...hiss.map(high)) - Math.min(...hiss.map(high)) > 6 &&
      airyHigh.reduce((s, f) => s + f.entropy, 0) / airyHigh.length < 0.862 &&
      recent.some((f) => f.treble > 0.48 && f.db > softFloor)
    const whisper =
      this.tick >= 24 &&
      rms > softFloor &&
      rms < -23 &&
      ((airy >= 5 && (continuing || breathStart)) || articulate) &&
      this.tick >= this.ringingUntil &&
      this.tick > this.voicedUntil + 32
    if (
      (rms <= floor && !whisper) ||
      this.tick - this.lastImpact < 18 ||
      recent.every((f) => f.bass > 0.93 && f.center < 195)
    ) {
      this.emit('silence', rms)
      return
    }
    const nVoice = recent.filter(
      (f) => f.pitch > 0.6 && f.bass > 0.075 && f.center > 320 && f.bass < 0.86,
    ).length
    if (nVoice >= 4) this.voicedUntil = this.tick + 20
    let kind: Kind = 'unknown'
    if (this.active >= 7 && rms > -51 && this.tick < this.voicedUntil) kind = 'speech'
    else if (whisper) {
      kind = 'whisper'
      if (breathStart || articulate) this.breathUntil = this.tick + 48
      this.holdFloorUntil = this.breathUntil
    }
    this.emit(kind, rms)
  }

  private impact(g: Frame[], h = describe(g)): Kind {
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
    // Start and tail are separate: a low-passed hand clap can have very
    // little treble while still having no sustained tabletop resonance.
    const snr = maxDb - this.noiseDb
    const clear = snr > 21 && maxDb > -38 && h.pitched < 3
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
      h.front.hz < 1700 &&
      h.tail.hz < 1900 &&
      h.start <= 4
    )
      return 'clap'
    if (
      clear &&
      maxDb > -30 &&
      h.duration <= 2 &&
      h.crest > 8 &&
      h.decay > 24 &&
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
      maxDb > -55 &&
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
    if (
      h.tail.lo > 0.6 &&
      h.tail.hz < 650 &&
      h.pitched < 4 &&
      h.duration >= 7 &&
      maxDb > -27 &&
      (maxDb > -24 || h.front.lo < 0.8) &&
      snr > 20 &&
      h.decay >= 6 &&
      h.front.entropy > 0.37 &&
      h.crest > 5
    )
      return 'tap'
    if (maxDb < -39 && !this.impacts.ready) return 'unknown'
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
    // Prefer a broad, noise-like attack over the bass heuristic only
    // if the release also stays broadband.
    if (
      clear &&
      h.front.entropy > 0.73 &&
      h.tail.entropy > 0.67 &&
      h.front.hi > 0.06 &&
      h.tail.hi > 0.055 &&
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
