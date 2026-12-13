// Regression fixtures. Offsets and levels are variants of the same recordings.
import assert from 'node:assert/strict'
import { Detector } from '../src/detector.ts'
import { add, bed, load, peak, hz } from './first-input.mjs'
const sound = (id) => peak(load(new URL('./fixtures/' + id + '.wav', import.meta.url)))
const crumple = sound('rustle/757230')
const rip = sound('rustle/511333')
const snap = sound('rev02/416928')
const clap = sound('rev02/753483')
function play(pcm, size = 512) {
  const motion = []
  const detector = new Detector(hz, (e) => {
    if (e.kind !== 'silence' && e.kind !== 'unknown') motion.push(e)
  })
  assert.equal(detector.impacts.sensitivity, 30)
  for (let k = 0; k < pcm.length; k += size) detector.process(pcm.subarray(k, k + size))
  return motion
}
function place(data, clip, start, db, offset = 0) {
  add(data, clip, start + clip.index / hz, db, offset)
}
let trials = 0
for (const sample of [crumple, rip]) {
  for (const phase of [0, 51, 116, 171, 235]) {
    for (const db of [null, -18, -30, -42]) {
      const pcm =
        db === null
          ? new Float32Array(sample.clip.length + hz)
          : bed(sample.clip.length / hz + 1, -67, 211)
      place(pcm, sample, 0.5, db, phase)
      assert.deepEqual(play(pcm), [], 'Rustle triggered motion, ' + phase + ' samples, ' + db + ' dBFS')
      trials++
    }
  }
}
// Friction must not consume the first real gesture or start a cooldown.
const mixed = bed(8, -72, 18)
place(mixed, crumple, 0.8, -20)
place(mixed, rip, 2, -21)
place(mixed, snap, 4.1, -30)
place(mixed, crumple, 5, -21)
place(mixed, clap, 6.2, -27)
const events = play(mixed)
assert.deepEqual(
  events.map((e) => e.kind),
  ['snap', 'clap'],
)
assert.deepEqual(events, play(mixed, 997))
for (const [i, clip, t] of [
  [0, snap, 4.1],
  [1, clap, 6.2],
]) {
  const delay = events[i].time - t - clip.index / hz
  assert(delay >= 0 && delay <= 0.1)
}
// A previous gesture and its echo are not paper. Preserve the short path.
for (const [id, kind, gap] of [
  ['validation/868384', 'clap', 0.42],
  ['validation/503122', 'snap', 0.18],
]) {
  const data = bed(2.3, -69, 765)
  const sample = sound(id)
  for (let i = 0; i < 4; i++) add(data, sample, 0.3 + i * gap, -25)
  const hits = play(data).filter((e) => ['snap', 'clap'].includes(e.kind))
  assert.deepEqual(
    hits.map((e) => e.kind),
    Array(4).fill(kind),
  )
}
console.log(
  'Rustle controls',
  trials,
  'passed. Subsequent gestures',
  events.map((e) => [e.kind, e.time]),
)
