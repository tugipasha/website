import './output.mjs'
import { initPhysics, Fracture, step } from '../src/physics.ts'
import { Motion } from '../src/motion.ts'
import { Detector } from '../src/detector.ts'
import parts from '../public/pieces.json' with { type: 'json' }
import { readFileSync, writeFileSync } from 'node:fs'
import { decodeShell } from '../src/shell.ts'
import assert from 'node:assert/strict'
import { Matrix4, Vector3 } from 'three'
await initPhysics
const raw = readFileSync('tests/fixtures/recordings-demo.wav')
const mono = Float32Array.from(
  new Int16Array(raw.buffer, raw.byteOffset + 44, (raw.length - 44) / 2),
  (x) => x / 32768,
)
const claps = []
const d = new Detector(48000, (e) => {
  if (e.kind === 'clap') claps.push(e)
})
for (let i = 0; i < mono.length; i += 128) d.process(mono.subarray(i, i + 128))
assert.equal(claps.length, 1)
const { level } = claps[0],
  seed = 0.36
const { packed: vertices, index, outer } = await decodeShell(readFileSync('public/clay.bin'))
const samples = parts.map(() => new Set())
for (const k of index.subarray(0, outer)) samples[vertices[12 * k + 11]].add(k)
const surface = samples.map((s, i) => {
  assert(s.size > 0 && s.size === parts[i].samples)
  return s.size
})
const sim = () => {
  const m = new Motion()
  m.physics = new Fracture(parts)
  return m
}
const engine = sim(),
  f = engine.physics
const overlapping = []
for (const [i, b] of f.bodies.entries()) {
  const c = b.collider(0)
  for (let j = 0; j < i; j++) {
    const o = f.bodies[j].collider(0)
    if (c.intersectsShape(o.shape, o.translation(), o.rotation())) overlapping.push([i, j])
  }
}
assert.deepEqual(overlapping, [])
const results = {
  clap: claps[0],
  seed,
  surface,
  overlapping,
  links: f.links.length,
  tests: {},
  cycles: [],
}
for (const side of ['intact', 'left', 'right']) {
  const m = sim(),
    f = m.physics
  f.weaken(side)
  m.hit('clap', level, seed)
  m.hit('clap', level)
  assert.equal(m.claps, 1)
  const counts = []
  for (let i = 1; i <= 120; i++) {
    m.step(step)
    if (!(i % 6)) counts.push([(i * 1000) / 120, f.count])
  }
  const contact = f.contacts.sort((a, b) => b.impulse - a.impulse)[0]
  assert.equal(f.count, parts.length)
  assert(f.bodies.every((b) => b.mass() > 0))
  assert(
    f.releases.every((r) => r.position.every((v, j) => Math.abs(v - parts[r.id].center[j]) < 0.00001)),
  )
  let control
  if (contact) {
    const { a, b, ms } = contact
    const compare = (disable) => {
      const copy = sim(),
        g = copy.physics
      // Keep all contacts except this specific a/b pair in the counterfactual.
      if (disable)
        g.bodies.forEach((body, i) =>
          body.collider(0).setCollisionGroups(i === a ? 0x0001fffd : i === b ? 0x0002fffe : 0x0004ffff),
        )
      g.weaken(side)
      copy.hit('clap', level, seed)
      copy.step(Math.round((ms / 1000) * 120) / 120)
      const vel = [a, b].map((i) => new Vector3().copy(g.bodies[i].linvel()).toArray())
      g.dispose()
      return vel
    }
    const on = compare(false),
      off = compare(true)
    control = {
      on,
      off,
      deltaMps: on.map((v, i) => new Vector3(...v).distanceTo(new Vector3(...off[i]))),
    }
    assert(Math.max(...control.deltaMps) > 0.00001)
  }
  console.log(
    side,
    f.origin,
    f.releases.slice(0, 5).map((x) => [x.id, x.ms]),
    contact,
    control?.deltaMps,
  )
  results.tests[side] = { origin: f.origin, counts, releases: f.releases, contact, control }
  f.dispose()
}
assert.equal(new Set(Object.values(results.tests).map((r) => r.releases[0].id)).size, 3)
assert(Object.values(results.tests).some((x) => x.contact))
engine.step(5)
assert.equal(engine.stage, 'Sağlam')
engine.hit('snap')
engine.step(0.1)
assert(engine.glint > 0 && engine.snapLift > 0 && engine.claps === 0)
engine.step(0.4)
assert.equal(engine.snapLift, 0)
assert(engine.glint < 0 && !engine.ink)
// Speech should change the opening, survive word gaps, and leave no lasting damage.
const openings = []
for (const volume of [0.18, 0.48, 0.93]) {
  for (let i = 0; i < 24; i++) {
    engine.hit('speech', volume)
    engine.step(1 / 60)
  }
  assert(!engine.ink && !engine.crack && engine.width < 1 && engine.voiceTip > 0)
  openings.push(engine.strain)
  for (let i = 0; i < 9; i++) engine.step(1 / 60)
  assert(engine.strain > 0)
}
assert(openings[0] < openings[1] && openings[1] < openings[2])
for (let i = 0; i < 60; i++) engine.step(1 / 60)
assert(!engine.strain && !engine.voice && f.resting)
results.openings = openings
// Music still stresses the actual links.
for (let i = 0; i < 8; i++) {
  engine.hit('beat', 0.8)
  for (let j = 0; j < 20; j++) {
    engine.hit('music', 0.45)
    engine.step(0.02)
  }
}
assert(engine.crack > 0.5 && f.links.some((l) => l.fatigue > 0))
engine.reset()
engine.hit('clap', 0.7, 0.36)
for (let frame = 0; frame < 420; frame++) {
  if (frame >= 36 && frame % 3 === 0) engine.hit('speech', 0.52 + 0.37 * Math.sin(frame * 0.48))
  engine.step(1 / 60)
  if (frame === 150) assert(engine.repairing)
}
assert(f.resting && engine.claps === 1 && engine.strain > 0)
results.continuousSpeech = {
  afterSeconds: 7,
  resting: f.resting,
  claps: engine.claps,
  strain: engine.strain,
}
engine.reset()
for (let i = 0; i < 10; i++) {
  engine.hit('clap', level, (seed + 0.17 * i) % 1)
  engine.step(1.49)
  assert.equal(f.count, parts.length)
  engine.step(0.93)
  assert(engine.repairing)
  if (!i) {
    const id = f.origin
    const pose = f.transform(id, new Matrix4())
    engine.hit('speech', 0.4)
    assert(engine.repairing)
    assert(pose.equals(f.transform(id, new Matrix4())))
    engine.step(1.52)
    assert(engine.repairing)
  }
  engine.step(3.56)
  assert(f.resting && !engine.repairing && engine.healed)
  let maxErr = 0
  f.bodies.forEach((b, k) => {
    assert(f.transform(k, new Matrix4()).equals(new Matrix4()))
    maxErr = Math.max(maxErr, new Vector3().copy(b.translation()).distanceTo(f.centers[k]))
  })
  assert(maxErr < 1e-6)
  results.cycles.push({ first: f.releases[0].id, pieces: f.releases.length, maxErr })
}
f.dispose()
writeFileSync('test-results/physics.json', JSON.stringify(results, null, 2))
console.log('10 cycles OK')
