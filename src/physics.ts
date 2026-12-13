import R from '@dimforge/rapier3d-compat'
import { Euler, Quaternion, Vector3 as V, Matrix4 } from 'three'
export const orientation = new Euler(-0.58, 0.69, 0.084, 'ZYX')
export const initPhysics = R.init()
export const step = 1 / 120
type Point = [number, number, number]
export interface Piece {
  center: Point
  mass: number
  area: number
  samples: number
  trace?: [number, number, number][]
  hull: number[]
  bonds: [number, number, number, number, number][]
}
export type Weakness = 'intact' | 'left' | 'right'
const gravity = new V(0, -9.81, 0).applyQuaternion(new Quaternion().setFromEuler(orientation).invert())
const up = new V(0, 1, 0).applyQuaternion(new Quaternion().setFromEuler(orientation).invert())
const unit = new V(1, 1, 1)
const v = (a: { x: number; y: number; z: number }) => new V(a.x, a.y, a.z)
const q = (a: { x: number; y: number; z: number; w: number }) => new Quaternion(a.x, a.y, a.z, a.w)
const round = (n: number) => Math.round(n * 1e5) / 1e5
const plain = (x: V) => x.toArray().map(round)
type Link = {
  fatigue: number
  i: number
  j: number
  strength: number
  load: number
  broken: boolean
  mid: V
  distance: number
}
export class Fracture {
  world = new R.World(gravity)
  centers: V[]
  bodies: R.RigidBody[] = []
  pieces: Piece[]
  links: Link[] = []
  incident: Link[][]
  free: boolean[]
  signal: Float64Array
  damage: Float64Array
  time = 0
  acc = 0
  origin = -1
  intensity = 0
  count = 0
  resting = true
  releases: { id: number; ms: number; mass: number; position: number[]; impact: number[] }[] = []
  contacts: {
    a: number
    b: number
    ms: number
    impulse: number
    before: number[]
    after: number[]
    point: number[]
  }[] = []
  private index = new Map<number, number>()
  private restore: { pos: V; rot: Quaternion }[] = []
  private diagnostics: boolean
  private shifted: Float64Array
  constructor(pieces: Piece[], diagnostics = true) {
    this.diagnostics = diagnostics
    this.shifted = new Float64Array(pieces.length)
    this.pieces = pieces
    this.centers = pieces.map((p) => new V(...p.center))
    this.incident = pieces.map(() => [])
    this.free = pieces.map(() => false)
    this.signal = new Float64Array(pieces.length)
    this.damage = this.signal.slice()
    // World units are metres. Slow simulation time uniformly for the installation.
    this.world.timestep = step * 0.54
    pieces.forEach((p, i) => {
      const body = this.world.createRigidBody(
        R.RigidBodyDesc.fixed()
          .setTranslation(...p.center)
          .setLinearDamping(2.48)
          .setAngularDamping(2.1)
          .setCcdEnabled(true),
      )
      const hull = R.ColliderDesc.convexHull(new Float32Array(p.hull))
      if (!hull) throw Error('Geçersiz dışbükey gövde ' + i)
      const col = this.world.createCollider(
        hull.setMass(p.mass).setRestitution(0.29).setFriction(0.4),
        body,
      )
      this.index.set(col.handle, i)
      this.bodies.push(body)
      for (const [j, length, x, y, z] of p.bonds) {
        if (i >= j) continue
        const distance = this.centers[i].distanceTo(this.centers[j])
        const strength =
          (0.53 + Math.sqrt(length) * 0.63) * (0.87 + 0.31 * Math.sqrt(p.mass + pieces[j].mass))
        const link = {
          fatigue: 0,
          i,
          j,
          strength,
          load: 0,
          broken: false,
          mid: new V(x, y, z),
          distance,
        }
        this.links.push(link)
        this.incident[i].push(link)
        this.incident[j].push(link)
      }
    })
  }
  reset() {
    for (const [i, body] of this.bodies.entries()) {
      if (!this.free[i]) continue
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      body.setBodyType(R.RigidBodyType.Fixed, false)
      body.setTranslation(this.centers[i], true)
      body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true)
    }
    this.world.propagateModifiedBodyPositionsToColliders()
    this.free.fill(false)
    this.signal.fill(0)
    this.damage.fill(0)
    for (const l of this.links) {
      l.load = 0
      l.broken = false
      l.fatigue = 0
    }
    this.resting = true
    this.count = 0
    this.acc = 0
    this.time = 0
    this.origin = -1
    this.restore = []
  }
  // Track the length reached on each physical join, in the same order
  // and metric as the visible thread. No rigid motion until impact.
  traceDamage(tip: number) {
    const reached = new Map<Link, number>()
    this.pieces.forEach(({ trace }, i) => {
      if (!trace) return
      for (const [j, d, length] of trace) {
        if (d >= tip) continue
        const link = this.incident[i].find((l) => l.i === j || l.j === j)
        if (!link) continue
        reached.set(link, (reached.get(link) ?? 0) + Math.min(tip - d, length))
      }
    })
    for (const [link, length] of reached) {
      link.fatigue = Math.max(link.fatigue, 1 - Math.exp(-length * 6))
      for (const i of [link.i, link.j]) this.damage[i] = Math.max(this.damage[i], 0.77 * link.fatigue)
    }
  }
  weaken(side: Weakness, amount = 1) {
    if (side === 'intact') return
    const focus = new V(side === 'left' ? -1 : 1, 0.38, 0.18)
    this.centers.forEach((c, i) => {
      const d = c.distanceToSquared(focus)
      this.damage[i] = Math.max(this.damage[i], amount * Math.exp(-d / 0.215))
    })
  }
  strike(level: number, seed = Math.random()) {
    this.resting = false
    this.restore = []
    this.time = 0
    this.acc = 0
    this.releases = []
    this.contacts = []
    this.signal.fill(0)
    this.intensity = Math.max(0.05, Math.min(1, level))
    let best = -Infinity
    // Seed selects a load site on the shell. Audio carries no direction.
    const theta = seed * 2 * Math.PI
    const point = new V(Math.sin(theta), 0.24 + 0.38 * Math.sin(theta * 3.7), Math.cos(theta))
    for (let i = 0; i < this.centers.length; i++) {
      const affinity = 3.6 * this.damage[i] - 0.19 * this.centers[i].distanceToSquared(point)
      if (affinity > best) {
        best = affinity
        this.origin = i
      }
    }
    this.signal[this.origin] = 1
    if (this.count === this.bodies.length) this.kick(this.origin, 0.25)
  }
  private kick(i: number, scale = 1) {
    const center = this.centers[i],
      body = this.bodies[i],
      mass = this.pieces[i].mass
    const axis = center.clone()
    if (axis.y < -0.73) axis.z -= 0.54 * axis.y
    axis.y += 0.26
    const dir = axis.normalize()
    const point = this.incident[i].reduce((a, b) => (a.load > b.load ? a : b)).mid
    const contact = v(body.worldCom()).lerp(
      scale === 1
        ? point
        : point.clone().sub(center).applyQuaternion(q(body.rotation())).add(v(body.translation())),
      0.15,
    )
    const tangent = point.clone().sub(center).normalize()
    dir.addScaledVector(tangent, 0.45).addScaledVector(up, 0.29)
    dir.addScaledVector(this.centers[this.origin].clone().normalize(), 0.29)
    dir.normalize()
    const speed =
      (3.4 + this.intensity * 4.5) *
      Math.min(1.75, Math.pow(0.092 / mass, 0.19)) *
      (1 + 0.27 * this.damage[i])
    const impulse = dir.multiplyScalar(mass * speed * scale)
    body.applyImpulseAtPoint(impulse, contact, true)
    if (this.diagnostics)
      this.releases.push({
        id: i,
        ms: round(this.time * 1000),
        mass,
        position: plain(center),
        impact: plain(contact),
      })
  }
  private fracture() {
    // Local load spreads across shared edges, with distance-dependent attenuation.
    // A cohesive link fails when integrated tensile stress exceeds its capacity.
    const next = this.shifted
    next.set(this.signal)
    for (const l of this.links) {
      const { i, j, distance } = l
      const pressure = Math.max(this.signal[i], this.signal[j])
      if (!pressure) continue
      const front = (step * (4 + 6 * this.intensity)) / (0.23 + distance)
      next[i] = Math.min(1, next[i] + (pressure - this.signal[i]) * front)
      next[j] = Math.min(1, next[j] + (pressure - this.signal[j]) * front)
      if (l.broken) continue
      const weakness = Math.max(l.fatigue, this.damage[i], this.damage[j])
      const stress = (pressure * pressure * (11 + 22 * this.intensity)) / (1 - 0.79 * weakness)
      l.load += step * stress
      l.broken = l.load >= l.strength
    }
    this.shifted = this.signal
    this.signal = next
    for (let i = 0; i < this.bodies.length; i++) {
      if (this.free[i] || this.incident[i].some((l) => !l.broken)) continue
      this.free[i] = true
      this.count++
      this.bodies[i].setBodyType(R.RigidBodyType.Dynamic, true)
      this.bodies[i].recomputeMassPropertiesFromColliders()
      this.kick(i)
    }
  }
  private integrate() {
    this.time += step
    if (this.count < this.bodies.length) this.fracture()
    const log = this.diagnostics && this.contacts.length < 16
    const before = log ? this.bodies.map((b) => v(b.linvel())) : []
    this.world.step()
    if (!log) return
    this.bodies.forEach((body, i) => {
      if (!this.free[i]) return
      const collider = body.collider(0)
      this.world.contactPairsWith(collider, (other) => {
        const j = this.index.get(other.handle)!
        if (!this.free[j] || i >= j) return
        this.world.contactPair(collider, other, (m) => {
          for (let k = 0; k < m.numContacts(); k++) {
            const impulse = m.contactImpulse(k)
            if (impulse < 0.0002 || m.numSolverContacts() === 0) continue
            this.contacts.push({
              a: i,
              b: j,
              ms: round(this.time * 1000),
              impulse: round(impulse),
              before: plain(before[i]),
              after: plain(v(body.linvel())),
              point: plain(v(m.solverContactPoint(0))),
            })
          }
        })
      })
    })
  }
  advance(dt: number) {
    if (this.resting) return
    this.acc += dt
    while (this.acc + 1e-10 >= step) {
      this.acc -= step
      this.integrate()
    }
  }
  beginRepair() {
    for (const [i, b] of this.bodies.entries()) {
      if (!this.free[i]) continue
      b.setLinvel({ x: 0, y: 0, z: 0 }, true)
      b.setAngvel({ x: 0, y: 0, z: 0 }, true)
    }
    this.restore = this.bodies.map((b) => ({ pos: v(b.translation()), rot: q(b.rotation()) }))
  }
  repair(t: number) {
    const f = (1 - t) ** 3 * (1 + 3 * t)
    this.bodies.forEach((body, i) => {
      if (!this.free[i]) return
      const r = this.restore[i]
      body.setTranslation(this.position.copy(this.centers[i]).lerp(r.pos, f), true)
      body.setRotation(this.rotation.identity().slerp(r.rot, f), true)
    })
    if (t === 1) this.reset()
  }
  private position = new V()
  private rotation = new Quaternion()
  transform(i: number, out: Matrix4) {
    if (!this.free[i]) return out.identity()
    const b = this.bodies[i],
      r = b.rotation(),
      p = b.translation()
    const rot = this.rotation.set(r.x, r.y, r.z, r.w)
    const delta = this.position.copy(this.centers[i]).applyQuaternion(rot)
    delta.set(p.x - delta.x, p.y - delta.y, p.z - delta.z)
    return out.compose(delta, rot, unit)
  }
  dispose() {
    this.world.free()
  }
}
