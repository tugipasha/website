// Only previously used development data and deterministic synthetic room tone.
// These gain tests do not count as an independent recognition benchmark.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Detector } from '../src/detector.ts'

const rate = 48000
function load(name) {
  const data = readFileSync(new URL('./fixtures/' + name + '.wav', import.meta.url))
  return Float32Array.from(
    new Int16Array(data.buffer, data.byteOffset + 44, (data.length - 44) / 2),
    (v) => v / 32768,
  )
}
const voice = load('rev02/802089')
const clap = load('clap')
function room(duration, db = -77) {
  let seed = 1
  return Float32Array.from(
    { length: rate * duration },
    () =>
      10 ** (db / 20) *
      Math.sqrt(12) *
      ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296 - 0.5),
  )
}
const mix = (clip, db, duration, ambient) =>
  room(duration, ambient).map((v, i) => v + (clip[i] ?? 0) * 10 ** (db / 20))

function analyse(clip) {
  const events = []
  const detector = new Detector(rate, (e) => events.push(e))
  detector.process(room(1))
  detector.process(clip)
  detector.process(room(1))
  return events
}
const rows = []
for (const [name, clip] of [
  ['soft 180 ms', mix(voice, -26, 0.18)],
  ['normal 1.5 s', mix(voice, 0, 1.5)],
  ['quiet 1.5 s', mix(voice, -30, 1.5)],
  ['fan', load('validation/709869')],
  ['keyboard', load('keyboard')],
  ['speech', load('validation/541622')],
  ['white', room(3, -48)],
  ['ambient', room(3)],
  ['silence', new Float32Array(rate)],
  ['clap -14', mix(clap, -14, 1.2)],
  ['clap -7', mix(clap, -7, 1.2)],
  ['clap 0', mix(clap, 0, 1.2)],
]) {
  const events = analyse(clip)
  const responses = events.filter((e) => e.kind === 'speech')
  const impacts = events.filter((e) => ['clap', 'snap', 'tap'].includes(e.kind))
  rows.push({
    name,
    responses: responses.length,
    firstMs: responses.length ? Math.round((responses[0].time - 1) * 1000) : null,
    lastMs: responses.length ? Math.round((responses.at(-1).time - 1) * 1000) : null,
    speech: events.filter((e) => e.kind === 'speech').length,
    impacts: impacts.map((e) => e.kind).join(','),
    level: impacts[0]?.level.toFixed(3),
  })
}
console.table(rows)
for (const row of rows.slice(0, 3))
  assert.ok(row.firstMs !== null && row.firstMs >= 0 && row.firstMs <= 120)
assert.ok(rows[1].lastMs > 1000)
for (const row of rows.slice(0, -3)) assert.equal(row.impacts, '')
for (const i of [3, 4, 6, 7, 8]) assert.equal(rows[i].responses, 0)
assert.ok(rows[5].speech > 0)
for (const row of rows.slice(-3)) assert.equal(row.impacts, 'clap')
assert.ok(+rows.at(-1).level > +rows.at(-2).level && +rows.at(-2).level > +rows.at(-3).level)
for (const hz of [16000, 44100, 48000]) {
  const detector = new Detector(hz, () => {})
  const tone = Float32Array.from({ length: hz }, (_, i) => 0.1 * Math.sin((2 * Math.PI * 400 * i) / hz))
  detector.process(tone)
  assert.ok(Math.abs(detector.rawDb + 23.01) < 0.03)
  assert.ok(Math.abs(detector.smoothDb + 23.01) < 0.03)
  detector.process(new Float32Array(hz / 100))
  assert.ok(detector.rawDb < -95 && detector.smoothDb > -30)
}
const log = []
const detector = new Detector(rate, (e) => log.push(e))
detector.calibrate()
assert.equal(detector.calibration.phase, 'silence')
detector.process(room(2))
assert.equal(detector.calibration.phase, 'speech')
detector.process(mix(voice, -20, 4))
console.log('calibration', detector.calibration)
assert.equal(detector.calibration.phase, 'done')
assert.ok(detector.calibration.snrDb > 9)
assert.ok(log.every((e) => e.kind === 'silence'))
detector.process(room(0.5))
detector.process(mix(voice, -29, 0.25))
assert.ok(log.some((e) => e.kind === 'speech' && e.time >= 6.5 && e.time <= 6.62))
const medians = []
for (const db of [-38, -26, -14, -26, -38]) {
  detector.process(room(0.5))
  log.length = 0
  detector.process(mix(voice, db, 2.5))
  const levels = log
    .filter((e) => e.kind === 'speech')
    .map((e) => e.level)
    .sort((a, b) => a - b)
  medians.push(levels[Math.floor(levels.length / 2)])
}
console.log('Calibrated voice levels', medians)
assert(
  medians[0] < medians[1] &&
    medians[1] < medians[2] &&
    medians[2] > medians[3] &&
    medians[3] > medians[4],
)
assert(Math.abs(medians[0] - medians[4]) < 0.05)
detector.calibrate()
detector.process(room(6))
assert.equal(detector.calibration.phase, 'failed')
detector.calibrate()
detector.process(room(2))
detector.cancelCalibration()
assert.equal(detector.calibration.phase, 'idle')
assert.equal(detector.calibration.noiseDb, null)
console.log('Gain, onset, noise, metering, calibration and cancellation checks passed.')

// Sustained coloured background should not be learned as a voice.
for (const coefficient of [0.4, 0.6, 0.8, 0.88, 0.9, 0.95, 0.99]) {
  let previous = 0
  const filtered = room(5, -50.79).map((v) => (previous = previous * coefficient + v))
  const events = analyse(filtered)
  assert.equal(
    events.filter((e) => ['speech', 'clap', 'snap', 'beat', 'drop'].includes(e.kind)).length,
    0,
  )
}
console.log('Seven coloured noise controls passed.')
