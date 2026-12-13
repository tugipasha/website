import type { Kind } from './events.ts'
import { Fracture, type Weakness } from './physics.ts'
export const clamp = (x: number) => Math.min(1, Math.max(0, x))
export class Motion {
  time = 0
  paused = false
  last = -10
  clapTime = -10
  speechTime = -10
  snapTime = -10
  beatTime = -10
  musicTime = -10
  musicLevel = 0
  beatLevel = 0
  pulse = 0
  musicGold = false
  get musical() {
    return this.time - this.musicTime < 0.25
  }
  get wave() {
    return (this.time - this.beatTime) * 4.2
  }
  duration = 0
  crack = 0
  ink = 0
  strain = 0
  shake = 0
  volume = 0
  voice = 0
  private body = 0
  get expression() {
    return clamp(this.voice + 0.45 * (1 - this.voice) * Math.max(0, this.voice - this.body))
  }
  // The heavier base follows the previous part of the syllable.
  get weightShift() {
    return this.voice > 0 ? this.body - this.voice : 0
  }
  get voiceTip() {
    return this.expression * 1.35
  }
  healed = 0
  progress = 0
  claps = 0
  repairStart = -1
  private rest = [0, 0]
  physics?: Fracture
  get repairing() {
    return this.repairStart >= 0
  }
  get age() {
    return this.time - this.clapTime
  }
  get moving() {
    if (this.paused) return false
    return (
      !!(this.physics && !this.physics.resting) ||
      this.repairing ||
      this.crack > this.ink ||
      this.musical ||
      this.time - this.beatTime < 2.5 ||
      this.glint >= 0 ||
      this.voice > 0 ||
      this.strain > 0
    )
  }
  get stage() {
    if (this.repairing) return 'Onarım'
    if (this.physics && !this.physics.resting)
      return this.physics.count < this.physics.pieces.length * 0.44 ? 'İlk kırılma' : 'Dağılma'
    if (this.glint >= 0) return 'Şıklatma'
    if (this.musical) return 'Ritim'
    if (this.strain > 0.001) return 'Konuşma'
    if (this.healed || this.ink > 0) return 'Altın dikiş'
    return this.crack > 0 ? 'Çatlak' : 'Sağlam'
  }
  get width() {
    if (this.expression > 0 && this.crack === 0) return 0.29 + 0.55 * this.expression
    return this.crack === 0
      ? 0
      : 0.39 + 0.14 * clamp(this.duration) + 0.19 * clamp((this.duration - 1) / 2)
  }
  get opacity() {
    return Math.max(clamp(this.duration * 5.5) * 0.96, clamp(this.expression * 2))
  }
  get glint() {
    const t = (this.time - this.snapTime) / 0.49
    const extent =
      this.crack > 0 ? Math.max(0.26, Math.min(0.94, this.crack)) : this.healed ? 1.12 : 0.72
    return t < 1 ? extent * (1 - (1 - clamp(t * 1.45)) ** 2) : -1
  }
  get snapLift() {
    const t = (this.time - this.snapTime) / 0.49
    return t >= 0 && t < 1 ? Math.sin(Math.PI * Math.sqrt(t)) ** 2 * (1 - t) : 0
  }
  get flash() {
    const t = (this.time - this.snapTime) / 0.49
    return clamp((1 - t) * 3.4)
  }
  reset() {
    const physics = this.physics
    physics?.reset()
    Object.assign(this, new Motion(), { physics })
  }
  hit(kind: Kind, level = 1, seed?: number) {
    if (this.paused || kind === 'silence' || kind === 'unknown') return
    // Continuous speech and local glints never postpone a physical return.
    if (kind === 'speech') {
      this.speechTime = this.time
      this.volume = clamp(level)
      return
    }
    if (kind === 'snap') {
      this.snapTime = this.time
      return
    }
    if (kind === 'music' || kind === 'beat' || kind === 'drop') {
      this.musicTime = this.time
      if (kind === 'music') this.musicLevel = level
      else {
        this.beatTime = this.time
        this.beatLevel = level
      }
      // The rhythm continues through the flight. Do not restart the physics
      // clock or interrupt reassembly on every note of the same phrase.
      if (this.physics && !this.physics.resting) return
      if (kind !== 'drop') {
        this.last = this.time
        this.repairStart = -1
        return
      }
    }
    if ((kind === 'clap' || kind === 'drop') && this.age < 0.4) return
    this.repairStart = -1
    this.last = this.time
    if (kind === 'clap' || kind === 'drop') {
      this.musicGold = kind === 'drop'
      this.clapTime = this.time
      this.claps++
      this.physics?.strike(level, seed)
    }
  }
  inspect(side: Weakness = 'left', age = 0.18334, level = 0.5897249495191093, seed = 0.36) {
    this.reset()
    this.physics?.weaken(side)
    this.hit('clap', level, seed)
    this.step(age)
    this.paused = true
  }
  step(dt: number) {
    if (this.paused) return
    const before = this.time
    this.time += dt
    this.shake = 0
    // Two time constants follow consonants and syllable accents. A soft tail
    // spans short inter-word gaps and never invents motion in silence.
    const elapsed = this.time - this.speechTime
    const goal = this.volume * Math.exp(-Math.max(0, elapsed - 0.032) * 19)
    this.voice += (goal - this.voice) * (1 - Math.exp(-dt * (goal > this.voice ? 58 : 17)))
    this.body += (this.voice - this.body) * (1 - Math.exp(-dt * 6.5))
    if (this.voice < 0.0005) this.voice = 0
    const age = this.time - this.beatTime
    this.pulse = this.beatLevel * (1 - Math.exp(-age * 95)) * Math.exp(-age * 10)
    if (this.physics?.resting) {
      this.shake += this.pulse * 0.023 * Math.cos(age * 31)
    }
    const x = this.expression
    const target = Math.max(
      0.015 * x + 0.036 * x * x,
      this.pulse * 0.058 + (this.musical ? this.musicLevel * 0.003 : 0),
    )
    this.strain += (target - this.strain) * (1 - Math.exp(-dt * (target > this.strain ? 78 : 28)))
    if (this.strain < 0.00001) this.strain = 0
    // Beat energy and bright synth passages drive the same cut graph.
    if (this.musical && this.physics?.resting && this.crack < 1.6) {
      this.duration += dt
      this.crack = Math.min(1.6, this.crack + dt * (0.08 * this.musicLevel + 1.02 * this.pulse))
      this.physics.traceDamage(this.crack)
    }
    const f = this.physics
    const begin = this.last + 1.5
    if (!this.repairing) f?.advance(Math.max(0, Math.min(this.time, begin) - before))
    if (this.time >= begin && (this.repairing || (f && !f.resting) || this.crack > this.ink)) {
      if (!this.repairing) {
        this.repairStart = begin
        this.rest = [this.ink, this.progress]
        f?.beginRepair()
      }
      const t = clamp((this.time - this.repairStart) / 3.55)
      if (f && !f.resting) {
        f.repair(t)
        this.progress = this.rest[1] + (1 - this.rest[1]) * clamp((t - 0.54) / 0.46)
      }
      this.ink = this.rest[0] + (this.crack - this.rest[0]) * (1 - (1 - t) ** 2)
      if (t >= 1) {
        if (this.claps) this.healed = 1
        this.repairStart = -1
        this.progress = 0
      }
    }
  }
}
