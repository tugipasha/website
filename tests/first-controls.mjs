import './output.mjs'
// Exercise three resampling phases and fresh starts, including non-gestures.
import { Detector } from '../src/detector.ts'
import { Detector as Old } from './baseline/gestures/detector.ts'
import { read, load, bed, hz, peak, add } from './first-input.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const rows = []
for (const { id, kind } of JSON.parse(readFileSync('test-results/deney.json'))) {
  const sample = peak(load('tests/fixtures/' + id + '.wav'))
  const target = ['clap', 'snap'].includes(kind) ? kind : 'none'
  for (const db of [-24, -37, -43]) {
    for (let off = 0; off < 3; off++) {
      const at = 0.1 + off * 0.002
      const pcm = bed(target === 'none' ? sample.clip.length / hz + 0.35 : 0.52, -67, 108 + off)
      add(pcm, sample, target === 'none' ? sample.index / hz + 0.075 : at, db, off)
      const hits = (Type) =>
        read(Type, pcm)
          .map((e) => e.kind)
          .join('+') || 'none'
      rows.push({ id, target, db, off, old: hits(Old), new: hits(Detector) })
    }
  }
}
for (const kind of ['clap', 'snap', 'none']) {
  const r = rows.filter((q) => q.target === kind)
  console.log(
    kind,
    r.length,
    r.filter((q) => q.old === kind).length,
    r.filter((q) => q.new === kind).length,
  )
}
const falseHits = rows.filter(
  (q) => (q.target === 'none' && q.new !== 'none') || (q.target === 'snap' && q.new.includes('clap')),
)
console.log('false positives', falseHits.length, falseHits.slice(0, 3))
writeFileSync('test-results/kontrol-sesleri.json', JSON.stringify(rows, null, 2))
assert.equal(falseHits.length, 0)
for (const kind of ['clap', 'snap']) {
  const set = rows.filter((row) => row.target === kind)
  const score = (version) => set.filter((row) => row[version] === kind).length
  assert(score('new') >= score('old'), kind)
  assert(
    set.every((row) => row.db !== -24 || row.new === kind),
    kind,
  )
}

// Recreate real worklet chunks and reset inside the old clap lockout.
for (const [id, kind] of [
  ['clap', 'clap'],
  ['validation/796088', 'snap'],
]) {
  const hits = []
  const d = new Detector(hz, (e) => {
    if (['clap', 'snap', 'drop'].includes(e.kind)) hits.push(e.kind)
  })
  const pcm = bed(0.165, -67, 109)
  add(pcm, peak(load('tests/fixtures/' + id + '.wav')), 0.04, -24)
  assert(!d.receiving)
  for (let n = 1; n <= 2; n++) {
    for (let i = 0; i < pcm.length; i += 512) d.process(pcm.subarray(i, i + 512))
    assert(d.receiving && Math.abs(d.peakDb + 24) < 0.5)
    assert.deepEqual(hits, Array(n).fill(kind))
    d.resetGestures()
    assert.equal(d.peakDb, -100)
  }
}
console.log('Reset and first hit in 512-sample blocks passed.')
