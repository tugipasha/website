import './output.mjs'
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'sonic-sculpture-ses-'))
const wav = join(dir, 'ses.wav')
const clip = readFileSync('tests/fixtures/rev02/802089.wav')
const rate = 48000,
  out = Buffer.alloc(44 + rate * 2 * 18)
clip.copy(out, 0, 0, 44)
out.writeUInt32LE(out.length - 8, 4)
out.writeUInt32LE(out.length - 44, 40)
function add(t, seconds, gain) {
  for (let i = 0; i < rate * seconds; i++)
    out.writeInt16LE(
      Math.round(clip.readInt16LE(44 + i * 2) * gain),
      44 + (Math.round(t * rate) + i) * 2,
    )
}
add(2.55, 3, 0.32)
for (let i = 0; i < 3; i++) add(6.6 + 3.1 * i, 3, [0.04, 0.16, 0.64][i])
writeFileSync(wav, out)
const b = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + wav + '%noloop',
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
  await p.getByRole('button', { name: 'Konuşmamı ayarla' }).click()
  const log = [],
    values = [[], [], []]
  const shots = [3, 7.5, 10.6, 13.7]
  const start = Date.now()
  while (Date.now() - start < 17600) {
    const r = await p.locator('aside').evaluate((a) => ({
      time: parseFloat(
        [...a.querySelectorAll('dt')].find((e) => e.textContent === 'Zaman').nextElementSibling
          .textContent,
      ),
      percent: parseFloat(a.querySelector('.voice-level span')?.textContent || '0'),
      phase: a.querySelector('.cal b,.cal p')?.textContent,
      ...Object.fromEntries(
        [...a.querySelectorAll('dt')].map((x) => [x.textContent, x.nextElementSibling.textContent]),
      ),
    }))
    if (r.time !== log.at(-1)?.time) {
      log.push(r)
      for (let i = 0; i < 3; i++) {
        const t = r.time - 6.6 - i * 3.1
        if (t > 0.12 && t < 2.94) values[i].push(r.percent)
      }
      if (r.time >= shots[0]) {
        await p.screenshot({ path: 'test-results/mikrofon-' + shots.shift() + '.png' })
      }
    }
    await p.waitForTimeout(40)
  }
  const medians = values.map((v) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)])
  const slider = p.getByRole('slider', { name: 'Konuşma hassasiyeti' })
  const impactSlider = p.getByRole('slider', { name: 'Alkış ve şıklatma hassasiyeti' })
  assert.equal(await impactSlider.inputValue(), '30')
  await slider.focus()
  await p.keyboard.press('ArrowRight')
  assert.equal(await slider.inputValue(), '1')
  assert.equal(await impactSlider.inputValue(), '30')
  await p.keyboard.press('h')
  assert.equal(await p.locator('main').count(), 0)
  await p.keyboard.press('h')
  await p.locator('.mic').click()
  writeFileSync('test-results/mikrofon.json', JSON.stringify({ medians, errors, log }, null, 2))
  console.log('Median UI speech response (%)', medians, 'errors', errors)
  assert.deepEqual(errors, [])
  assert(log.some((r) => r.phase?.includes('Konuşma ayarı etkin')))
  assert(log.every((r) => r['Darbe sayısı'] === '0' && !r.Ritim))
  assert(log.at(-1).Heykel === 'Sağlam')
  assert(medians[0] > 0 && medians[1] > medians[0] + 8 && medians[2] > medians[1] + 8)
} finally {
  await b.close()
  rmSync(dir, { recursive: true, force: true })
}
