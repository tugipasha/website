// Run with Node 22. Optional: --wav /tmp/sequence.wav writes a browser playback fixture.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { Detector } from '../src/detector.ts'

const hz = 48000
const at = (sec) => Math.round(sec * hz)
const load = (name) => {
  const b = readFileSync(new URL(`./fixtures/${name}.wav`, import.meta.url))
  assert.equal(b.toString('ascii', 36, 40), 'data')
  assert.equal(b.readUInt16LE(20), 1)
  assert.equal(b.readUInt16LE(22), 1)
  assert.equal(b.readUInt32LE(24), hz)
  assert.equal(b.readUInt16LE(34), 16)
  return Float32Array.from(
    new Int16Array(b.buffer, b.byteOffset + 44, (b.length - 44) / 2),
    (v) => v / 32768,
  )
}
function saveWav(file, pcm) {
  const b = Buffer.alloc(44 + pcm.length * 2)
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
  b.writeUInt32LE(pcm.length * 2, 40)
  pcm.forEach((x, i) => b.writeInt16LE(Math.round(x * 32767), 44 + 2 * i))
  writeFileSync(file, b)
}
const validation = (id) => load('validation/' + id)
const quiet = (seconds) => new Float32Array(at(seconds))
function join(...parts) {
  const output = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const p of parts) {
    output.set(p, offset)
    offset += p.length
  }
  return output
}
function normalize(data, target = 0.6) {
  const peak = data.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
  return data.map((v) => (v * target) / peak)
}
function run(samples, size = 128, rate = hz) {
  const events = []
  const d = new Detector(rate, (e) => {
    assert.ok(!['tap', 'whisper'].includes(e.kind), 'Kaldırılan olay üretildi: ' + e.kind)
    assert.ok(Number.isFinite(e.db) && e.level >= 0 && e.level <= 1)
    assert.ok(!events.length || events.at(-1).time <= e.time)
    events.push(e)
  })
  for (let i = 0; i < samples.length; i += size) d.process(samples.subarray(i, i + size))
  assert.ok(Number.isFinite(d.noiseDb))
  return events
}
const impacts = (events) => events.filter((e) => ['clap', 'snap', 'drop', 'beat'].includes(e.kind))
const kinds = (events) => impacts(events).map((e) => e.kind)
const times = (events) =>
  impacts(events)
    .map((e) => e.kind + '@' + e.time.toFixed(3))
    .join(', ') || '—'
const counts = (events) =>
  ['speech', 'unknown'].map((k) => events.filter((e) => e.kind === k).length).join('/')
const report = (name, expected, events) =>
  console.log(name.padEnd(21), expected.padEnd(12), times(events), '  ', counts(events))
let failures = 0
function check(name, actual, expected) {
  try {
    assert.deepEqual(actual, expected)
  } catch {
    console.error(`${name} beklenen ${JSON.stringify(expected)}, sonuç ${JSON.stringify(actual)}`)
    failures++
  }
}

// Labels were assigned from the source descriptions, listening and waveform inspection.
// These are real recordings. No use of the detector's own labels as ground truth.
const clips = [
  [208875, 'clap'],
  [244325, 'desk'],
  [463685, 'clap'],
  [496088, 'snap'],
  [503122, 'snap'],
  [541622, 'speech'],
  [709869, 'fan'],
  [796088, 'snap'],
  [810474, 'whisper'],
  [860147, 'snap'],
  [868384, 'clap'],
]
console.log('Kayıt                 Beklenen     Darbeler @ sn   Konuşma/belirsiz kare sayısı')
for (const name of ['clap', 'snap', 'wood', 'keyboard']) {
  const expected = { clap: 'clap', snap: 'snap ×3', wood: 'desk', keyboard: 'keyboard' }[name]
  const events = run(join(load(name), quiet(0.5)))
  report(name, expected, events)
  if (expected === 'desk')
    check(
      name + ' hareket',
      events.some((e) => e.kind === 'speech'),
      false,
    )
  check(
    name,
    kinds(events),
    { clap: ['clap'], snap: Array(3).fill('snap'), wood: [], keyboard: [] }[name],
  )
}
for (const [id, expected] of clips) {
  const data = validation(id)
  for (const mode of ['raw', 'peak .60']) {
    if (mode !== 'raw' && ['speech', 'whisper', 'fan'].includes(expected)) continue
    const source = mode === 'raw' ? data : normalize(data)
    const events = run(join(quiet(1), source, quiet(0.5)))
    report(id + ' ' + mode, expected, events)
    const desired = ['clap', 'snap'].includes(expected) ? [expected] : []
    check(id + ' ' + mode, kinds(events), desired)
    if (expected === 'desk')
      check(
        id + ' hareket',
        events.some((e) => e.kind === 'speech'),
        false,
      )
    if (expected === 'speech') check(id, events.filter((e) => e.kind === expected).length >= 5, true)
  }
}

// Two actual consecutive desk hits. Exclude the third hit beginning around 0.93 s.
const samples = {
  desk: normalize(validation(244325).slice(0, at(0.86))),
  snap: normalize(validation(796088)),
  clap: normalize(validation(463685)),
  speech: validation(541622).slice(0, at(2.5)),
  whisper: validation(810474),
}
const makeSequence = (order) =>
  join(quiet(1), ...order.flatMap((name) => [samples[name], quiet(0.55)]), quiet(5))
const orders = [
  ['snap', 'desk', 'clap', 'speech', 'whisper'],
  ['whisper', 'speech', 'clap', 'desk', 'snap'],
  ['desk', 'speech', 'snap', 'whisper', 'clap'],
]
const wavArg = process.argv.indexOf('--wav')
if (wavArg > 0) saveWav(process.argv[wavArg + 1], makeSequence(orders[0]))
for (const order of orders) {
  const stream = makeSequence(order)
  const events = run(stream)
  assert.deepEqual(events, run(stream, 997), 'Chunk length affects decisions')
  const expected = order.flatMap((x) => (['clap', 'snap'].includes(x) ? [x] : []))
  console.log(order.join(' → '), times(events), counts(events))
  check(order.join(' → '), kinds(events), expected)
  check('son sessizlik', events.at(-1)?.kind, 'silence')
  let start = 1
  for (const clip of order) {
    const stop = start + samples[clip].length / hz
    const window = events.filter((e) => e.time >= start && e.time < stop)
    if (clip === 'speech') check(clip, window.filter((e) => e.kind === clip).length >= 5, true)
    if (clip === 'desk') {
      check('çift masa darbesi', kinds(window), [])
      check(
        'masa hareketi',
        window.some((e) => e.kind === 'speech'),
        false,
      )
    }
    start = stop + 0.55
  }
}

// Independent synthetic controls: digital silence, fan-like hum, noise, two table hits.
for (const rate of [16000, 44100, 48000]) {
  let seed = 36
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296 - 0.5
  const room = Float32Array.from(
    { length: 5 * rate },
    (_, i) => random() * 0.004 + 0.009 * Math.sin((100 * Math.PI * i) / rate),
  )
  check('sessizlik ' + rate, kinds(run(new Float32Array(rate * 3), 128, rate)), [])
  check('oda ' + rate, kinds(run(room, 128, rate)), [])
  for (const time of [1.1, 1.31]) {
    for (let i = 0; i < rate * 0.2; i++) {
      const t = i / rate
      room[Math.round(time * rate) + i] += 0.52 * Math.exp(-t / 0.027) * Math.sin(2 * Math.PI * 277 * t)
    }
  }
  const double = run(room, 128, rate)
  check('çift darbe ' + rate, kinds(double), [])
  check(
    'çift darbe hareketi ' + rate,
    double.some((e) => e.kind === 'speech'),
    false,
  )
}

// Historical fixtures, now reused as regression controls.
const blind = [
  [332604, 'snap'],
  [478657, 'clap'],
  [561089, 'clap'],
  [63535, 'desk'],
  [646704, 'snap'],
  [743671, 'snap'],
  [99026, 'clap'],
]
const unseen = [
  [106095, 'snap'],
  [151219, 'clap'],
  [177611, 'desk'],
  [213919, 'clap'],
  [266323, 'desk'],
  [319812, 'snap'],
  [541886, 'desk'],
  [789009, 'snap'],
  [790714, 'clap'],
]
for (const [folder, label, set] of [
  ['blind', 'Üçüncü', blind],
  ['unseen', 'Son grup', unseen],
]) {
  for (const mode of ['raw', 'peak .60']) {
    let correct = 0
    for (const [id, expected] of set) {
      const data = load(folder + '/' + id)
      const events = run(join(quiet(1), mode === 'raw' ? data : normalize(data), quiet(0.5)))
      if (expected === 'desk') {
        const ignored = kinds(events).length === 0 && !events.some((e) => e.kind === 'speech')
        check('masa ' + id + ' ' + mode, ignored, true)
        if (ignored) correct++
      } else if (kinds(events).length === 1 && kinds(events)[0] === expected) correct++
      report(label + ' ' + id, expected, events)
    }
    console.log(mode, label, 'grup', correct, '/', set.length)
  }
}

if (failures) process.exitCode = 1
else console.log('Sıralama, tampon boyutu, sessizlik, oda gürültüsü ve çift darbe kontrolleri geçti.')
