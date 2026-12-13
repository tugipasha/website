// Disposable Chrome device. Never accesses the host microphone.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { add, bed, hz, load, peak } from './first-input.mjs'

const pcm = bed(10, -72, 18)
function place(id, time, db) {
  const sound = peak(load('tests/fixtures/' + id + '.wav'))
  add(pcm, sound, time + sound.index / hz, db)
}
place('rustle/757230', 0.8, -20)
place('rustle/511333', 2, -21)
place('rev02/416928', 4.1, -30)
place('rustle/757230', 5, -21)
place('rev02/753483', 6.2, -27)
const wav = Buffer.alloc(44 + 2 * pcm.length)
readFileSync('tests/fixtures/clap.wav').copy(wav, 0, 0, 44)
wav.writeUInt32LE(wav.length - 8, 4)
wav.writeUInt32LE(wav.length - 44, 40)
pcm.forEach((v, i) => wav.writeInt16LE(Math.round(v * 32767), 44 + i * 2))
const dir = mkdtempSync(join(tmpdir(), 'sonic-sculpture-rustle-'))
const input = join(dir, 'gestures.wav')
let browser
try {
  writeFileSync(input, wav)
  browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--use-file-for-fake-audio-capture=' + input + '%noloop',
      '--mute-audio',
    ],
  })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto(process.env.URL || 'http://localhost:4173/')
  await page.waitForSelector('.mic:enabled')
  await page.keyboard.press('d')
  await page.locator('.mic').click()
  const changes = []
  let state = '',
    quiet = 0
  const t0 = Date.now()
  while (Date.now() - t0 < 13000) {
    const row = await page
      .locator('aside')
      .evaluate((el) =>
        Object.fromEntries(
          [...el.querySelectorAll('dt')].map((dt) => [
            dt.textContent,
            dt.nextElementSibling.textContent,
          ]),
        ),
      )
    const t = parseFloat(row.Zaman),
      count = Number(row['Darbe sayısı'])
    if (t > 0) {
      const next = [row.Heykel, count, row['Son darbe']].join(' ')
      if (next !== state) {
        changes.push({ t, stage: row.Heykel, count, hit: row['Son darbe'] })
        console.log(t, next)
        state = next
      }
      if ((t > 0.65 && t < 4.06) || (t > 4.94 && t < 6.15)) {
        assert.equal(row.Heykel, 'Sağlam')
        assert.equal(count, t < 4.06 ? 0 : 1)
        quiet++
      }
      if (t > 7.4) break
    }
    await page.waitForTimeout(55)
  }
  await page.locator('.mic').click()
  assert(quiet > 20)
  assert.deepEqual([...new Set(changes.map((e) => e.hit.split(' · ')[0]))], ['—', 'Şıklatma', 'Alkış'])
  assert.equal(changes.at(-1).count, 2)
  assert(changes.some((s) => s.stage === 'Şıklatma') && changes.some((s) => s.stage === 'Dağılma'))
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  rmSync(dir, { recursive: true, force: true })
}
