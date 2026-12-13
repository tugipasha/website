import './output.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Detector } from '../src/detector.ts'
const rate = 48000
const tests = []
function track(clip) {
  const events = []
  const d = new Detector(rate, (e) => {
    if (e.kind === 'beat' || e.kind === 'drop') events.push(e)
  })
  for (let i = 0; i < clip.length; i += 512) d.process(clip.subarray(i, i + 512))
  return {
    bpm: d.bpm,
    beats: events.length,
    drops: events.filter((e) => e.kind === 'drop').map((e) => e.time),
  }
}
for (const file of [
  'snap',
  'wood',
  'keyboard',
  'validation/541622',
  'validation/709869',
  'validation/810474',
]) {
  const b = readFileSync('tests/fixtures/' + file + '.wav')
  const r = track(
    Float32Array.from(new Int16Array(b.buffer, b.byteOffset + 44, b.length / 2 - 22), (v) => v / 32768),
  )
  tests.push({ file, ...r })
  assert.equal(r.beats, 0)
}
for (const bpm of [96, 120, 150]) {
  for (const offset of [0, 0.83]) {
    const beat = 60 / bpm
    const audio = Float32Array.from({ length: Math.floor(rate * (offset + 16 * beat)) }, (_, i) => {
      const t = i / rate - offset
      if (t < 0) return 0
      const n = Math.floor(t / beat)
      const a = t - n * beat
      const drum =
        n >= 7 && n < 11
          ? 0
          : 0.65 * Math.exp(-a * 22) * Math.sin(2 * Math.PI * (60 * a + 2 * (1 - Math.exp(-22 * a))))
      return 0.085 * Math.sin(2 * Math.PI * 352 * t) + 0.03 * Math.sin(2 * Math.PI * 2630 * t) + drum
    })
    const r = track(audio)
    assert(Math.abs(r.bpm - bpm) < 2)
    assert.equal(r.drops.length, 1)
    assert(Math.abs(r.drops[0] - (11 * beat + offset)) < 0.095)
    tests.push({ tempo: bpm, offset, ...r })
  }
}
console.table(tests)
writeFileSync('test-results/ritim.json', JSON.stringify(tests, null, 2))
