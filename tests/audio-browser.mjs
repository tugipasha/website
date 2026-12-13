// This test runs the capture and file pipelines in a fresh Chrome profile.
// The input device is a WAV-backed fake, never the host microphone.
import assert from 'node:assert/strict'
import path from 'node:path'
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { createServer } from 'vite'

// The fake device plays predetermined local development recordings. No
// captured samples are written by the app or pulled back from the browser.
const dir = mkdtempSync(path.join(tmpdir(), 'sonic-sculpture-'))
const fake = path.join(dir, 'sanal.wav')
const wave = readFileSync('tests/fixtures/clap.wav')
const soft = readFileSync('tests/fixtures/rev02/802089.wav')
const hz = 48000
const input = Buffer.alloc(44 + hz * 8 * 2)
wave.copy(input, 0, 0, 44)
input.writeUInt32LE(input.length - 8, 4)
input.writeUInt32LE(input.length - 44, 40)
let seed = 7
for (let i = 0; i < hz * 8; i++) {
  const noise = ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296 - 0.5) * 16
  const index = i - hz * 2
  const voice = index >= 0 && index < 3 * hz ? soft.readInt16LE(44 + index * 2) * 0.04 : 0
  input.writeInt16LE(Math.round(noise + voice), 44 + i * 2)
}
wave.copy(input, 44 + hz * 7 * 2, 44)
writeFileSync(fake, input)
const server = await createServer({ server: { host: '127.0.0.1', port: 5267 }, logLevel: 'warn' })
await server.listen()
const url = server.resolvedUrls.local[0]
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + fake + '%noloop',
    '--autoplay-policy=no-user-gesture-required',
    '--mute-audio',
  ],
})
try {
  const p = await browser.newPage()
  p.on('pageerror', (e) => console.error(e))
  const requests = []
  p.on('request', (r) => requests.push(r.url()))
  await p.route(url, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Yerel ses testi</title>' }),
  )
  await p.goto(url)
  const result = await p.evaluate(async () => {
    const { AudioEngine } = await import('/src/audio.ts')
    const log = []
    let ends = 0
    const impulses = () => log.filter((e) => ['tap', 'snap', 'clap'].includes(e.kind)).map((e) => e.kind)
    const engine = new AudioEngine(
      (e) => log.push(e),
      () => ends++,
    )
    const start = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    let gUM = 0,
      stream
    navigator.mediaDevices.getUserMedia = async (opts) => {
      gUM++
      stream = await start(opts)
      return stream
    }
    const file = new File([await fetch('/tests/fixtures/clap.wav').then((r) => r.blob())], 'clap.wav')
    const wait = (n) => new Promise((r) => setTimeout(r, n))
    await engine.file(file)
    engine.calibrate()
    if (engine.calibration.phase !== 'idle') throw Error('Dosyada canlı kalibrasyon başladı')
    for (let i = 0; i < 60 && !ends; i++) await wait(50)
    const fileEvents = impulses()
    const fileMicCalls = gUM
    log.length = 0
    await engine.mic()
    const track = stream.getAudioTracks()[0]
    const label = engine.deviceName
    const actual = track.getSettings()
    const settings = {}
    for (const key of ['autoGainControl', 'noiseSuppression', 'echoCancellation']) {
      if (engine.settings[key] !== actual[key]) throw Error('Yanlış mikrofon ayarı ' + key)
      settings[key] = engine.settings[key] ?? null
    }
    if (!label || label !== track.label) throw Error('Giriş adı eşleşmiyor')
    engine.calibrate()
    const phases = new Set()
    let rawMax = -100,
      smoothMax = -100
    for (let i = 0; i < 290; i++) {
      phases.add(engine.calibration.phase)
      rawMax = Math.max(rawMax, engine.rawDb)
      smoothMax = Math.max(smoothMax, engine.smoothDb)
      if (log.at(-1)?.time >= 7.9) break
      await wait(40)
    }
    const calibration = { ...engine.calibration }
    if (log.some((e) => e.time <= 6 && e.kind !== 'silence')) throw Error('Kalibrasyonda olay oluştu')
    engine.stop()
    if (engine.deviceName || engine.calibration.phase !== 'idle')
      throw Error('Oturum verisi temizlenmedi')
    const micEvents = impulses()
    const endLength = log.length
    await wait(100)
    const stopped = track.readyState === 'ended' && log.length === endLength
    let release
    const delayed = new Promise((r) => {
      release = r
    })
    let ready
    const requested = new Promise((r) => {
      ready = r
    })
    navigator.mediaDevices.getUserMedia = async (opts) => {
      stream = await start(opts)
      ready()
      await delayed
      return stream
    }
    const pending = engine.mic()
    await requested
    engine.stop()
    release()
    await pending
    const cancelled = stream.getAudioTracks()[0].readyState === 'ended'
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException('Denied', 'NotAllowedError')
    }
    const rejection = await engine.mic().catch((e) => e.name)
    return {
      fileEvents,
      fileMicCalls,
      micEvents,
      stopped,
      ends,
      cancelled,
      rejection,
      metadata: { label, settings, phases: [...phases], calibration, rawMax, smoothMax },
    }
  })
  console.log(result)
  const { metadata, ...outcome } = result
  assert.deepEqual(metadata.phases, ['silence', 'speech', 'done'])
  assert.ok(metadata.calibration.snrDb > 3)
  assert.ok(metadata.rawMax > -70 && metadata.smoothMax > -60)
  assert.deepEqual(outcome, {
    fileEvents: ['clap'],
    fileMicCalls: 0,
    micEvents: ['clap'],
    stopped: true,
    ends: 1,
    cancelled: true,
    rejection: 'NotAllowedError',
  })
  assert.ok(requests.every((r) => r.startsWith(url)))
} finally {
  await browser.close()
  await server.close()
  unlinkSync(fake)
  rmdirSync(dir)
}
