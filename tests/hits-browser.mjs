import './output.mjs'
import { chromium } from 'playwright'
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'porcelain-'))
const wave = join(dir, 'input.wav')
const load = (f) => readFileSync('tests/fixtures/' + f + '.wav')
const n = 48000,
  out = Buffer.alloc(44 + 2 * n * 22)
load('clap').copy(out, 0, 0, 44)
out.writeUInt32LE(out.length - 8, 4)
out.writeUInt32LE(out.length - 44, 40)
function add(t, f, gain) {
  const x = load(f)
  for (let i = 0; i < x.length - 44; i += 2)
    out.writeInt16LE(Math.round(x.readInt16LE(i + 44) * gain), 44 + Math.round(t * n) * 2 + i)
}
const train = !process.argv.includes('--default')
const prefix = train ? '' : 'varsayilan-'
const start = train ? 8.9 : 1.6
if (train)
  for (const k of [0, 1, 2]) {
    add(1.8 + k * 1.02, 'rev02/416928', 0.4 - k * 0.05)
    add(5.25 + k * 1.02, 'rev02/753483', 0.65 - k * 0.1)
  }
add(start, 'rev02/416928', 0.056)
add(start + 1.15, 'rev02/250139', 0.45)
add(start + 2.5, 'rev02/753483', 0.37)
writeFileSync(wave, out)
const b = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + wave + '%noloop',
    '--mute-audio',
  ],
})
try {
  const p = await b.newPage({ viewport: { width: 1600, height: 900 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('console', (e) => {
    if (e.type() === 'error') errors.push(e.text())
  })
  await p.goto(process.env.URL || 'http://localhost:4173/')
  await p.waitForSelector('.mic:enabled')
  await p.keyboard.press('d')
  await p.locator('.mic').click()
  if (train) await p.getByRole('button', { name: 'Darbeleri tanıt' }).click()
  const read = () =>
    p.locator('aside').evaluate((a) => ({
      training: a.querySelector('.training b')?.textContent,
      info: [...a.querySelectorAll('.cal p')].map((el) => el.textContent).join(' '),
      ...Object.fromEntries(
        [...a.querySelectorAll('dt')].map((x) => [x.textContent, x.nextElementSibling.textContent]),
      ),
    }))
  const log = []
  let deskReadings = 0
  const snap = async (name) => p.screenshot({ path: 'test-results/' + prefix + name + '.png' })
  const t0 = Date.now()
  let step = train ? 0 : 1
  while (Date.now() - t0 < (start + 4.8) * 1000) {
    const row = await read()
    const t = parseFloat(row.Zaman)
    if (t >= start + 1.15 && t < start + 2.47) {
      deskReadings++
      assert.equal(row.Heykel, 'Sağlam')
      assert.equal(row['Son darbe'].split(' · ')[0], 'Şıklatma')
    }
    const last = log.at(-1)
    if (!last || ['training', 'info', 'Son darbe', 'Heykel'].some((key) => last[key] !== row[key])) {
      log.push(row)
      console.log(row.Zaman, row.training, row.info, row['Son darbe'], row.Heykel)
    }
    if (step === 0 && row.training?.includes('Alkışla')) {
      await snap('tanit')
      step++
    }
    if (step === 1 && row['Son darbe'].includes('Şıklatma')) {
      await p.waitForTimeout(58)
      await snap('siklatma')
      step++
    }
    if (step === 2 && row.Heykel === 'Dağılma') {
      await snap('alkis')
      step++
    }
    await p.waitForTimeout(50)
  }
  await p.locator('.mic').click()
  writeFileSync('test-results/' + prefix + 'sanal.json', JSON.stringify({ log, errors }, null, 2))
  assert.deepEqual(errors, [])
  assert(deskReadings > 0)
  if (train) assert(log.some((r) => r.info?.includes('Kişisel darbe ayarı etkin')))
  assert(log.some((r) => r.Heykel === 'Şıklatma'))
  assert(log.some((r) => r.Heykel === 'Dağılma'))
  assert.deepEqual(
    [...new Set(log.map((r) => r['Son darbe']))].map((last) => last.split(' · ')[0]),
    ['—', 'Şıklatma', 'Alkış'],
  )
} finally {
  await b.close()
  rmSync(dir, { recursive: true, force: true })
}
