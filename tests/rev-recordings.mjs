import './output.mjs'
// Node 22 --experimental-strip-types. Do not adjust detector settings to these clips.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { Detector as Before } from './baseline/recordings/detector.ts'
const url = (path) => new URL(path, import.meta.url)
const out = (name) => url('../test-results/recordings' + name)
const read = (path) => readFileSync(url(path))
const digest = (path) => createHash('sha256').update(read(path)).digest('hex')
const hz = 48000
const at = (t) => Math.round(t * hz)
const silence = (t) => new Float32Array(at(t))
function load(name) {
  const bytes = read('./fixtures/' + name + '.wav')
  assert.equal(bytes.readUInt16LE(20), 1)
  assert.equal(bytes.readUInt16LE(22), 1)
  assert.equal(bytes.readUInt32LE(24), hz)
  assert.equal(bytes.readUInt16LE(34), 16)
  assert.equal(bytes.toString('ascii', 36, 40), 'data')
  return Float32Array.from(
    new Int16Array(bytes.buffer, bytes.byteOffset + 44, (bytes.length - 44) / 2),
    (x) => x / 32768,
  )
}
function concat(...parts) {
  const v = new Float32Array(parts.reduce((t, p) => t + p.length, 0))
  let i = 0
  for (const p of parts) {
    v.set(p, i)
    i += p.length
  }
  return v
}
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length)
function level(x, db) {
  const gain = 10 ** (db / 20) / rms(x)
  assert.ok(gain * peak(x) < 1)
  return x.map((v) => v * gain)
}
function room(n) {
  let seed = 7109
  return level(
    Float32Array.from({ length: n }, (_, i) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 2 ** 32 - 0.5 + 0.3 * Math.sin((i * Math.PI * 100) / hz)
    }),
    -76,
  )
}
function bed(x) {
  const noise = room(x.length)
  return x.map((v, i) => v + noise[i])
}
function wav(x) {
  const b = Buffer.alloc(44 + x.length * 2)
  b.write('RIFF')
  b.writeUInt32LE(b.length - 8, 4)
  b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20)
  b.writeUInt16LE(1, 22)
  b.writeUInt32LE(hz, 24)
  b.writeUInt32LE(hz * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(x.length * 2, 40)
  assert.ok(peak(x) < 1)
  x.forEach((v, i) => b.writeInt16LE(Math.round(32767 * v), 44 + 2 * i))
  return b
}
const demo = bed(
  concat(
    silence(1.5),
    level(load('rev02/254014'), -63),
    silence(0.85),
    level(load('rev02/503270'), -42),
    silence(0.85),
    load('validation/463685'),
    silence(6.5),
  ),
)
writeFileSync(out('-demo.wav'), wav(demo))
const old9 = {
  106095: 'snap',
  151219: 'clap',
  177611: 'tap',
  213919: 'clap',
  266323: 'tap',
  319812: 'snap',
  541886: 'tap',
  789009: 'snap',
  790714: 'clap',
}
const fresh9 = {
  734612: 'clap',
  412060: 'clap',
  753483: 'clap',
  250139: 'tap',
  799581: 'tap',
  443289: 'tap',
  416960: 'snap',
  850533: 'snap',
  416928: 'snap',
}
const calibration = bed(
  concat(silence(2), level(load('validation/810474').slice(at(0.25), at(2.75)), -59)),
)
const round = (v) => (v == null ? null : Math.round(100 * v) / 100)
function feed(d, x) {
  for (let i = 0; i < x.length; i += 128) d.process(x.subarray(i, i + 128))
}
function capture(Detector, x, cal = false) {
  const events = []
  const d = new Detector(hz, (e) => events.push(e))
  if (cal) {
    d.calibrate()
    feed(d, calibration)
    assert.ok(events.every((e) => e.kind === 'silence'))
    events.length = 0
  }
  feed(d, x)
  const offset = cal ? 4.5 : 0
  const frames = events.map((e) => ({ ...e, time: Math.round((e.time - offset) * 1000) }))
  const impulses = frames.filter((e) => ['tap', 'clap', 'snap'].includes(e.kind))
  return { frames, impulses, calibration: d.calibration ?? null }
}
const counts = (frames) =>
  Object.fromEntries(
    ['whisper', 'speech', 'unknown', 'tap', 'snap', 'clap'].map((k) => [
      k,
      frames.filter((e) => e.kind === k).length,
    ]),
  )
function impulses(Detector, dir, set, target) {
  const clips = Object.entries(set).map(([id, expected]) => {
    const voice = load(dir + '/' + id)
    const scale = target ? target / peak(voice) : 1
    const { frames, impulses: found } = capture(
      Detector,
      concat(
        silence(1),
        voice.map((v) => v * scale),
        silence(0.5),
      ),
    )
    return {
      id,
      expected,
      correct: found.length === 1 && found[0].kind === expected,
      found,
      counts: counts(frames),
    }
  })
  return {
    correct: clips.filter((c) => c.correct).length,
    falseClaps: clips.filter((c) => c.expected !== 'clap' && c.counts.clap > 0).length,
    clips,
  }
}
function breath(Detector, id, db, cal = false, shift = 0) {
  const src = level(load('rev02/' + id), db)
  const start = 2000 + shift,
    stop = start + Math.round(src.length / 48)
  const clip = bed(concat(silence(2), src, silence(2)))
  const { frames, calibration } = capture(
    Detector,
    shift ? concat(room(at(shift / 1000)), clip) : clip,
    cal,
  )
  const on = frames.filter((e) => e.time >= start && e.time <= stop)
  const whisper = on.filter((e) => e.kind === 'whisper')
  return {
    id,
    db,
    duration: Math.round(src.length / 48),
    cal,
    calibration: cal ? calibration : null,
    firstMs: whisper.length ? whisper[0].time - start : null,
    active: counts(on),
    pre: counts(frames.filter((e) => e.time < start)),
    after150ms: counts(frames.filter((e) => e.time > stop + 150)),
  }
}
function evaluate(Detector, path) {
  const out = { source: digest(path) }
  for (const [dir, set] of [
    ['unseen', old9],
    ['rev02', fresh9],
  ]) {
    for (const target of [null, 0.6])
      out[dir + (target ? 'Matched' : 'Raw')] = impulses(Detector, dir, set, target)
  }
  out.whispers = []
  for (const id of [254014, 503270, 641861, 802089]) {
    for (const db of [-68, -64, -60, -54, -42]) {
      out.whispers.push(breath(Detector, id, db))
      if (Detector !== Before) out.whispers.push(breath(Detector, id, db, true))
    }
  }
  // Shift the very same PCM over the 40 ms reporting interval in 5 ms increments.
  // This estimates alignment sensitivity, not the number of independent examples.
  out.alignment = []
  for (const id of [254014, 503270]) {
    for (const db of [-64, -60]) {
      for (const cal of Detector === Before ? [false] : [false, true]) {
        const delays = Array.from({ length: 8 }, (_, i) => breath(Detector, id, db, cal, i * 5).firstMs)
        out.alignment.push({ id, db, cal, delays })
      }
    }
  }
  const controls = {
    silence: silence(6),
    noise: room(at(6)),
    fan: load('validation/709869'),
    keyboard: load('keyboard'),
    speech: load('validation/541622'),
  }
  out.controls = []
  for (const [name, sound] of Object.entries(controls)) {
    for (const cal of Detector === Before ? [false] : [false, true]) {
      const { frames } = capture(Detector, sound, cal)
      out.controls.push({ name, cal, ...counts(frames) })
    }
  }
  const pcm = Float32Array.from(new Int16Array(wav(demo).buffer, 44, demo.length), (v) => v / 32768)
  const { frames, impulses: found } = capture(Detector, pcm)
  out.demo = {
    duration: round(demo.length / hz),
    impulses: found,
    whispers: [1500, 3090].map((start, i) => {
      const until = i === 0 ? 2240 : 5030
      const events = frames.filter((e) => e.kind === 'whisper' && e.time >= start && e.time < until)
      return { start, until, first: events[0]?.time ?? null, count: events.length }
    }),
  }
  return out
}
const before = evaluate(Before, './baseline/recordings/detector.ts')
assert.equal(before.unseenRaw.correct, 6)
assert.equal(before.unseenMatched.correct, 6)
const report = { before }
if (!process.argv.includes('--baseline')) {
  const { Detector } = await import('../src/detector.ts')
  report.after = evaluate(Detector, '../src/detector.ts')
}
writeFileSync(out(report.after ? '.json' : '-before.json'), JSON.stringify(report, null, 2) + '\n')
for (const [version, v] of Object.entries(report)) {
  console.log(version, v.source)
  for (const key of ['unseenRaw', 'unseenMatched', 'rev02Raw', 'rev02Matched']) {
    const group = v[key]
    console.log(
      key,
      group.correct + '/9',
      group.falseClaps,
      'false claps',
      group.clips
        .filter((c) => !c.correct)
        .map((c) => c.id + ' ' + c.expected + '→' + (c.found.map((e) => e.kind).join(',') || '—')),
    )
  }
  console.table(
    v.whispers.map((w) => ({
      id: w.id,
      dB: w.db,
      cal: w.calibration?.phase || '-',
      ms: w.firstMs,
      frames: w.active.whisper,
      speech: w.active.speech,
      pre: w.pre.whisper,
      post: w.after150ms.whisper,
    })),
  )
  console.table(v.controls)
  console.log(v.demo)
}
