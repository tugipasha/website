// Helpers for the public, mono, 48 kHz test fixtures.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
export const hz = 48000
export function load(path) {
  const b = readFileSync(path)
  assert.equal(b.readUInt16LE(22), 1)
  assert.equal(b.readUInt32LE(24), hz)
  assert.equal(b.readUInt16LE(34), 16)
  assert.equal(b.toString('ascii', 36, 40), 'data')
  return Float32Array.from(
    new Int16Array(b.buffer, b.byteOffset + 44, b.length / 2 - 22),
    (v) => v / 32768,
  )
}
export function peak(clip) {
  const index = clip.reduce((imax, v, i) => (Math.abs(v) > Math.abs(clip[imax]) ? i : imax), 0)
  return { clip, index, level: Math.abs(clip[index]) }
}
export function bed(seconds, noiseDb, seed = 1) {
  const scale = 10 ** (noiseDb / 20) * Math.sqrt(12)
  return Float32Array.from(
    { length: Math.round(seconds * hz) },
    () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296 - 0.5) * scale,
  )
}
export function add(data, sample, t, db, offset = 0) {
  const { clip, index, level } = sample
  const start = Math.round(t * hz) + offset - index
  const scale = db === null ? 1 : 10 ** (db / 20) / level
  for (let i = Math.max(0, -start); i < clip.length && i + start < data.length; i++)
    data[i + start] = Math.max(-1, Math.min(1, data[i + start] + clip[i] * scale))
}
export function read(Detector, pcm, rate = hz) {
  const hits = []
  const d = new Detector(rate, (e) => {
    if (['clap', 'snap', 'drop', 'beat'].includes(e.kind)) hits.push(e)
  })
  d.process(pcm)
  return hits
}
