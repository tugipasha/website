// Mono envelope in dBFS. The output scale controls visual motion only.
type Frame = { db: number; bass: number; center: number; pitch: number; entropy: number }
export interface Calibration {
  phase: 'idle' | 'silence' | 'speech' | 'done' | 'failed'
  progress: number
  noiseDb: number | null
  voiceDb: number | null
  snrDb: number | null
}
export const idleCalibration: Readonly<Calibration> = Object.freeze({
  phase: 'idle',
  progress: 0,
  noiseDb: null,
  voiceDb: null,
  snrDb: null,
})
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
const percentile = (values: number[], p: number) =>
  values.slice().sort((a, b) => a - b)[Math.floor(values.length * p)]
// A low-pitched vowel may carry nearly all its energy below 500 Hz.
// Exclude low rumble without discarding that vowel.
function voiced(f: Frame) {
  return (
    f.center > 195 &&
    f.center < 3850 &&
    f.entropy > 0.22 &&
    ((f.pitch > 0.6 && f.bass < 0.86) || (f.pitch > 0.87 && f.bass < 0.997))
  )
}
export class Voice {
  calibration: Calibration = idleCalibration
  private samples: number[] = []
  private ticks = 0
  private floor = -63
  private baseline: number[] = []
  private until = -1
  private sustain = -1
  private ref: number | null = null
  private nextUpdate = 0
  private vocalLevels: number[] = []
  trim = 0
  get noiseDb() {
    return this.floor
  }
  get reference() {
    return this.ref
  }
  get training() {
    return ['silence', 'speech'].includes(this.calibration.phase)
  }
  // A reset keeps the user's controls and a completed calibration. Pending
  // samples, speech holds and automatic estimates belong to the old run.
  copySettings(from: Voice) {
    this.trim = from.trim
    if (from.calibration.phase !== 'done') return
    this.calibration = { ...from.calibration }
    this.ref = from.calibration.voiceDb
    this.floor = from.calibration.noiseDb ?? this.floor
  }
  start() {
    this.calibration = { ...idleCalibration, phase: 'silence' }
    this.samples = []
    this.ticks = 0
    this.sustain = this.until = -1
  }
  cancel() {
    this.calibration = idleCalibration
    this.ticks = 0
    this.samples = []
    this.ref = null
    this.vocalLevels = []
    this.sustain = this.until = -1
  }
  collect(frame: Frame) {
    const state = this.calibration
    const quiet = state.phase === 'silence'
    const duration = quiet ? 400 : 800
    state.progress = ++this.ticks / duration
    if (this.ticks > 25 && (quiet || (voiced(frame) && frame.db > this.floor + 5)))
      this.samples.push(frame.db)
    if (this.ticks < duration) return
    if (quiet) {
      this.floor = clamp(percentile(this.samples, 0.5), -86, -26)
      this.baseline = this.samples
      state.noiseDb = this.floor
      state.phase = 'speech'
      state.progress = 0
    } else {
      const high = this.samples.length >= 48 ? percentile(this.samples, 0.9) : null
      state.voiceDb = high
      state.snrDb = high === null ? null : high - this.floor
      state.phase = high !== null && high > this.floor + 9 && high > -80 ? 'done' : 'failed'
      this.ref = state.phase === 'done' ? high : null
      this.vocalLevels = []
    }
    this.samples = []
    this.ticks = 0
  }
  // Learn the background between phrases, without slowly absorbing sustained vowels.
  ambient(db: number, tick: number) {
    if (tick < this.until && db > this.floor + 3) return
    this.baseline.push(db)
    if (this.baseline.length > 500) this.baseline.shift()
    if (tick % 20 !== 0 || !this.baseline.length) return
    const q = clamp(percentile(this.baseline, 0.18), -86, -30)
    const quiet = this.baseline.slice(-80)
    const steady = quiet.length === 80 && percentile(quiet, 0.9) - percentile(quiet, 0.1) < 6
    if (steady && q < -78 && percentile(quiet, 0.5) > -72) this.baseline = quiet
    const target = steady ? clamp(percentile(quiet, 0.2), -86, -30) : q
    this.floor =
      tick <= 100 ? Math.min(-46, target) : this.floor + clamp(target - this.floor, -4, steady ? 4 : 0.6)
  }
  follow(frames: Frame[], tick: number, blocked: boolean) {
    const recent = frames.slice(-6)
    const rms = 10 * Math.log10(recent.reduce((s, f) => s + 10 ** (f.db / 10), 0) / recent.length)
    const active = tick < this.until
    const margin = active ? 3 : 6
    // Decaying resonances can become tonal well after an unvoiced impact.
    const fading = !active && frames.some((f) => f.db > rms + 15)
    const audible = !fading && rms > this.floor + margin && rms > -82
    const evidence = frames.slice(-10).filter((f) => voiced(f) && f.db > this.floor + margin)
    const anchor =
      evidence.length >= 4 &&
      (evidence.filter((f) => f.pitch > 0.9 && f.entropy > 0.265).length >= 5 ||
        evidence.filter((f) => f.pitch > 0.75 && f.bass < 0.7).length >= 4)
    // Weak, intermittent pitch alone cannot keep the gate open indefinitely.
    if (anchor && !blocked) this.sustain = tick + 100
    const coherent = anchor || (active && tick < this.sustain && evidence.length >= 2)
    // Keep consonants inside a phrase. They do not start one by themselves.
    if (!blocked && audible && coherent) {
      this.until = tick + 86
      if (this.calibration.phase !== 'done') {
        this.vocalLevels.push(rms)
        if (this.vocalLevels.length > 450) this.vocalLevels.shift()
        if (this.ref === null) this.ref = clamp(rms + 7, -64, -13)
        else if (tick >= this.nextUpdate) {
          this.nextUpdate = tick + 24
          const high = percentile(this.vocalLevels, 0.9)
          this.ref += clamp(high - this.ref, -0.6, 5)
        }
      }
    }
    if (blocked || !audible || tick >= this.until) return { rms, level: 0 }
    const ref = Math.max(this.floor + 12, this.ref ?? -27)
    const bottom = Math.max(this.floor + 2, ref - 30)
    const scaled = clamp((rms + this.trim - bottom) / (ref + 4 - bottom), 0, 1)
    const aboveNoise = clamp((rms - this.floor - 2) / 6, 0, 1)
    return { rms, level: aboveNoise * (0.035 + 0.965 * scaled) }
  }
}
