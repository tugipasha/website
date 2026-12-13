// node --experimental-strip-types tests/voice-level.mjs [--baseline] [--json]
// Existing labeled fixtures, no calibration and no microphone. The RMS mask is
// only a proxy for audible portions of speech, not a transcript or word score.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Detector as Previous } from './baseline/speech/detector.ts'

const rate = 48000
const block = 1920 // 40 ms
const frames = (seconds) => Math.round(seconds * rate)
const gain = (db) => 10 ** (db / 20)
function load(name) {
  const b = readFileSync(new URL('./fixtures/' + name + '.wav', import.meta.url))
  assert.equal(b.toString('ascii', 36, 40), 'data')
  assert.equal(b.readUInt32LE(24), rate)
  assert.equal(b.readUInt16LE(22), 1)
  assert.equal(b.readUInt16LE(34), 16)
  return Float32Array.from(
    new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) / 2),
    (v) => v / 32768,
  )
}
function noise(n, db) {
  let seed = 701
  const scale = gain(db) * Math.sqrt(12)
  return Float32Array.from({ length: n }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return scale * (seed / 4294967296 - 0.5)
  })
}
function run(Type, samples) {
  const events = []
  const input = noise(samples.length + 2 * rate, -76)
  for (let i = 0; i < samples.length; ++i) input[i + rate] += samples[i]
  const detector = new Type(rate, (e) => {
    assert.ok(Number.isFinite(e.time) && e.level >= 0 && e.level <= 1)
    events.push({ ...e, ms: Math.round(1000 * (e.time - 1)) })
  })
  for (let i = 0; i < input.length; i += 512) detector.process(input.subarray(i, i + 512))
  return events
}
const speech = (e) => e.kind === 'speech' && e.level > 0
const other = (events) =>
  events.filter((e) => !['speech', 'silence', 'unknown'].includes(e.kind)).map((e) => e.kind)
function db(x) {
  return 10 * Math.log10(1e-12 + x.reduce((s, v) => s + v * v, 0) / x.length)
}
function correlation(points) {
  const mean = (i) => points.reduce((s, p) => s + p[i], 0) / points.length
  const x = mean(0),
    y = mean(1)
  let xx = 0,
    yy = 0,
    xy = 0
  for (const [a, b] of points) {
    xx += (a - x) ** 2
    yy += (b - y) ** 2
    xy += (a - x) * (b - y)
  }
  return xx * yy < 1e-10 ? null : +(xy / Math.sqrt(xx * yy)).toFixed(3)
}
function assess(Type, name, samples, attenuation) {
  const source = samples.map((x) => x * gain(attenuation))
  const events = run(Type, source)
  const voice = events.filter(speech)
  const rms = []
  for (let i = 0; i + block <= source.length; i += block) rms.push(db(source.subarray(i, i + block)))
  const top = [...rms].sort((a, b) => a - b)[Math.floor(0.95 * (rms.length - 1))]
  const threshold = Math.max(-66, top - 24)
  let active = 0,
    covered = 0,
    miss = 0,
    longest = 0
  const points = []
  for (let i = 0; i < rms.length; ++i) {
    if (rms[i] < threshold) {
      miss = 0
      continue
    }
    active++
    // At the end of each loud enough 40 ms window, is there a current
    // speech update from this or the previous 40 ms window? No lookahead.
    const t = (i + 1) * 40
    const current = voice.findLast((e) => e.ms <= t && e.ms > t - 80)
    if (current) {
      covered++
      miss = 0
    } else {
      miss += 40
      longest = Math.max(longest, miss)
    }
    points.push([rms[i], current?.level ?? 0])
  }
  assert.ok(active)
  return {
    name,
    attenuation,
    active,
    covered,
    percent: +((100 * covered) / active).toFixed(1),
    longestMissMs: longest,
    r: correlation(points),
    other: [...new Set(other(events))].join(','),
  }
}
const speechFiles = ['validation/541622', 'rev02/802089', 'rev02/641861']
const clips = speechFiles.map((name) => [name, load(name)])
const controls = [
  ['fan', load('validation/709869')],
  ['keyboard', load('keyboard')],
  ['white', noise(rate * 4, -46)],
  ['room', new Float32Array(rate * 3)],
  ['wood', load('wood')],
]
function staircase(Type) {
  // Repeat exactly the same voiced fragment, changing only the gain.
  const phrase = clips[0][1].slice(frames(0.6), frames(0.96))
  const levels = [-24, -12, 0, -12, -24]
  const input = new Float32Array(frames(0.48 * levels.length))
  levels.forEach((level, i) => {
    input.set(
      phrase.map((x, j) => x * gain(level) * Math.min(1, j / 240, (phrase.length - 1 - j) / 240)),
      frames(i * 0.48),
    )
  })
  const events = run(Type, input)
  const stairs = levels.map((level, i) => {
    const start = i * 480
    const hits = events.filter((e) => speech(e) && e.ms > start && e.ms <= start + 360)
    const vals = hits.map((e) => e.level).sort((a, b) => a - b)
    return {
      level,
      updates: hits.length,
      firstMs: hits.length ? hits[0].ms - start : null,
      median: vals.length
        ? +((vals[Math.floor((vals.length - 1) / 2)] + vals[Math.floor(vals.length / 2)]) / 2).toFixed(3)
        : 0,
    }
  })
  const last = events.findLast(speech)
  const lastEnd = (levels.length - 1) * 480 + 360
  return { stairs, endTailMs: last ? last.ms - lastEnd : null, other: other(events) }
}
function suite(Type) {
  const rows = clips.flatMap(([name, samples]) =>
    [0, -12, -24].map((a) => assess(Type, name, samples, a)),
  )
  const active = rows.reduce((s, r) => s + r.active, 0)
  const covered = rows.reduce((s, r) => s + r.covered, 0)
  const negative = controls.map(([name, clip]) => {
    const events = run(Type, clip)
    return { name, speech: events.filter(speech).length, other: [...new Set(other(events))].join(',') }
  })
  return {
    rows,
    total: { active, covered, percent: +((100 * covered) / active).toFixed(1) },
    ...staircase(Type),
    negative,
  }
}
const results = { previous: suite(Previous) }
if (!process.argv.includes('--baseline')) {
  const { Detector } = await import('../src/detector.ts')
  results.current = suite(Detector)
}
if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 2))
else
  for (const [version, run] of Object.entries(results)) {
    console.log(version, run.total)
    console.table(run.rows)
    console.table(run.stairs)
    console.log('Tail from last phrase end (ms)', run.endTailMs, 'other', run.other)
    console.table(run.negative)
  }

if (results.current) {
  const { total, negative, stairs, rows } = results.current
  assert(total.percent > 90)
  assert(rows.every((r) => !r.other && r.longestMissMs <= 200))
  assert(negative.every((r) => !r.speech && !r.other))
  const [a, b, c, d, e] = stairs.map((s) => s.median)
  assert(a < b && b < c && c > d && d > e)
}
