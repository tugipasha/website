// A local, labelled calibration. No PCM samples are retained. Feature distances
// compare two independent examples so a single stray click cannot win a class.
export type ImpactKind = 'snap' | 'clap'
const order: ImpactKind[] = ['snap', 'clap']
export interface ImpactFrame {
  db: number
  peak: number
  bass: number
  treble: number
  center: number
  entropy: number
  pitch: number
  power: number
}
export function describe(g: ImpactFrame[]) {
  const db = Math.max(...g.map((f) => f.db))
  const top = g.findIndex((f) => f.db === db)
  const start = g.findIndex((f) => f.db >= db - 5)
  const part = (from: number, to: number) => {
    const section = g.slice(from, to)
    const sum = section.reduce((s, f) => s + f.power, 0)
    function mean(key: 'bass' | 'treble' | 'center' | 'entropy') {
      return section.reduce((v, f) => v + f.power * f[key], 0) / Math.max(1e-18, sum)
    }
    return { lo: mean('bass'), hi: mean('treble'), hz: mean('center'), entropy: mean('entropy') }
  }
  const front = part(Math.max(0, start - 1), start + 4)
  const tail = part(start + 4, start + 11)
  const decay = db - 10 * Math.log10(g.slice(-4).reduce((s, f) => s + 10 ** (f.db / 10), 0) / 4)
  const duration = g.filter((f) => f.db > db - 13).length
  const crest = 20 * Math.log10(Math.max(...g.map((f) => f.peak)) + 1e-10) - db
  const pitched = g.filter((f) => f.pitch > 0.66 && f.db > db - 15).length
  const features = [
    ...[front, tail].flatMap((b) => [
      Math.sqrt(b.lo) * 2.7,
      Math.sqrt(b.hi) * 2.6,
      Math.log2(1 + b.hz / 500) * 1.2,
      b.entropy * 2,
    ]),
    Math.min(15, crest) / 6,
    Math.min(36, decay) / 16,
    duration / 7,
  ]
  return { db, top, start, front, tail, decay, duration, crest, pitched, features }
}
type Hit = ReturnType<typeof describe>
type Sample = { kind: ImpactKind; v: number[]; db: number }
function distance(a: number[], b: number[]) {
  return Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0))
}
export class ImpactProfile {
  // Decision thresholds only. Never scales PCM or the speech envelope.
  sensitivity = 30
  private saved: Sample[] = []
  private training: Sample[] | null = null
  private next = 0
  message = ''
  waiting(tick: number) {
    return tick < this.next
  }
  get active() {
    return !!this.training
  }
  get ready() {
    return this.saved.length === 6
  }
  copySettings(from: ImpactProfile) {
    this.sensitivity = from.sensitivity
    this.saved = from.saved.slice()
  }
  get count() {
    return this.training?.length ?? 0
  }
  get prompt() {
    return order[Math.floor(this.count / 3)]
  }
  start(tick: number) {
    this.training = []
    this.next = tick + 100
    this.message = ''
  }
  cancel() {
    this.training = null
    this.message = ''
  }
  clear() {
    this.cancel()
    this.saved = []
  }
  capture(h: Hit, tick: number, noise: number) {
    if (!this.training || tick < this.next) return
    if (h.start > 6 || h.decay < 6 || h.db < noise + 11 || h.pitched >= 7) {
      this.message = 'Net bir darbe duyulmadı. Tekrar dene.'
      return
    }
    this.training.push({ kind: this.prompt, v: h.features, db: h.db })
    this.next = tick + (this.count % 3 === 0 ? 200 : 110)
    this.message = ''
    if (this.count < 6) return
    const samples = this.training
    this.training = null
    // Reject indistinguishable or accidentally duplicated sound classes.
    for (const k of order) {
      const own = samples.filter((x) => x.kind === k),
        others = samples.filter((x) => x.kind !== k)
      const votes = own.filter((x) => {
        const near = Math.min(...own.filter((y) => y !== x).map((y) => distance(x.v, y.v)))
        const other = Math.min(...others.map((y) => distance(x.v, y.v)))
        return near < other && other > 0.35
      })
      if (votes.length < 2) {
        this.message = 'Sesler yeterince ayrışmadı. Ayarlar değişmedi. Tekrar dene.'
        return
      }
    }
    this.saved = samples
  }
  match(h: Hit, noise: number) {
    if (!this.ready || h.start > 6 || h.decay < 6 || h.db < noise + 11 || h.pitched >= 7) return
    const choices = order
      .map((kind) => {
        const samples = this.saved.filter((x) => x.kind === kind)
        const ds = samples.map((s) => distance(h.features, s.v)).sort((a, b) => a - b)
        return { kind, d: (ds[0] + ds[1]) / 2, db: Math.min(...samples.map((s) => s.db)) }
      })
      .sort((a, b) => a.d - b.d)
    const first = choices[0]
    const clap = first.kind === 'clap'
    if (first.d > (clap ? 1.15 : 1.42) || first.d > choices[1].d * (clap ? 0.72 : 0.85)) return
    if (
      clap &&
      (h.db < Math.max(noise + 14, first.db - 12 - this.sensitivity, -46 - this.sensitivity) ||
        h.pitched >= 4 ||
        h.tail.lo > 0.7)
    )
      return
    return first.kind
  }
}
