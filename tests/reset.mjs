// Offline regression. No browser, device permission or private recording required.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { Detector } from '../src/detector.ts'
import { Fracture, initPhysics } from '../src/physics.ts'
import { Motion } from '../src/motion.ts'
import { hz, load } from './first-input.mjs'
import pieces from '../public/pieces.json' with { type: 'json' }

await initPhysics
const scene = new Motion()
scene.physics = new Fracture(pieces)
const sample = (id) => load('tests/fixtures/' + id + '.wav')
const voice = sample('rev02/802089')
const snap = sample('validation/796088')
const clap = sample('clap')
let seen = new Set()
let d = new Detector(hz, (event) => {
  scene.hit(event.kind, event.level, 0.36)
  seen.add(event.kind)
})

// Use the actual 512-sample worklet with an in-memory message port.
let processor
runInNewContext(readFileSync('public/pcm.js', 'utf8'), {
  AudioWorkletProcessor: class {
    port = {
      postMessage(block) {
        d.process(block)
        scene.step(block.length / hz)
        seen.add(scene.stage)
      },
    }
  },
  registerProcessor(name, Type) {
    assert.equal(name, 'sonic-sculpture-pcm')
    processor = new Type()
  },
})
function feed(data) {
  const pcm = typeof data === 'number' ? new Float32Array(Math.round(data * hz)) : data
  for (let i = 0; i < pcm.length; i += 128) processor.process([[pcm.subarray(i, i + 128)]])
}
function reset() {
  d = d.restart(hz)
  processor.port.onmessage({ data: 'reset' })
  scene.reset()
  seen.clear()
  assert(!d.impacts.active && !d.voice.training && !d.receiving && !d.bpm)
  assert(!scene.paused && scene.stage === 'Sağlam' && !scene.claps)
}

assert.equal(d.impacts.sensitivity, 30)
assert.equal(d.voice.trim, 0)
d.voice.trim = 3
d.impacts.sensitivity = 21
for (const mode of ['training', 'speech calibration', 'paused', 'flight', 'repair', 'rhythm']) {
  feed(0.3)
  if (mode === 'training') d.trainImpacts()
  if (mode === 'speech calibration') d.calibrate()
  if (mode === 'paused') scene.paused = true
  if (mode === 'flight' || mode === 'repair') {
    scene.hit('clap', 0.8, 0.55)
    scene.step(mode === 'flight' ? 0.58 : 2.5)
    assert.equal(scene.repairing, mode === 'repair')
  }
  if (mode === 'rhythm') {
    feed(
      Float32Array.from({ length: hz * 2 }, (_, i) => {
        const t = i / hz,
          a = t % 0.5
        return 0.08 * Math.sin(2210 * t) + 0.65 * Math.exp(-a * 22) * Math.sin(2 * Math.PI * 68 * a)
      }),
    )
    assert(d.bpm > 0)
  }
  reset()
  assert.equal(d.voice.trim, 3)
  assert.equal(d.impacts.sensitivity, 21)
  feed(voice.subarray(0, 28000))
  feed(0.5)
  feed(snap)
  feed(0.55)
  feed(clap)
  feed(0.65)
  for (const key of ['speech', 'Konuşma', 'snap', 'Şıklatma', 'clap', 'Dağılma'])
    assert(seen.has(key), mode + ' / ' + key)
  assert.equal(scene.claps, 1)
  console.log(mode, 'OK')
  reset()
}

// Preserve completed settings, even if a new gesture training was interrupted.
d.calibrate()
feed(2)
feed(voice)
feed(1)
assert.equal(d.calibration.phase, 'done')
const saved = d.voice.reference
d.trainImpacts()
const training = new Float32Array(9 * hz)
for (let i = 0; i < 3; i++) {
  training.set(
    sample('rev02/416928').map((x) => x * (0.4 - i * 0.05)),
    Math.round((1.8 + i * 1.02) * hz),
  )
  training.set(
    sample('rev02/753483').map((x) => x * (0.65 - i * 0.1)),
    Math.round((5.25 + i * 1.02) * hz),
  )
}
feed(training)
assert(d.impacts.ready)
d.trainImpacts()
for (let i = 0; i < 10; i++) {
  feed(new Float32Array(384).fill(0.8))
  reset()
  assert.equal(d.voice.reference, saved)
  assert(d.impacts.ready && d.calibration.phase === 'done')
  feed(0.12)
  assert(d.peakDb < -90 && !scene.claps)
}
scene.physics.dispose()
console.log('Calibration, trained profile and partial buffers OK after 10 resets')
