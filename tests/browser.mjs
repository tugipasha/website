import './output.mjs'
import { chromium } from 'playwright'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const dest = process.env.SHOTS || 'test-results/gorsel'
mkdirSync(dest, { recursive: true })
const browser = await chromium.launch({ channel: 'chrome' })
const results = []
const errors = []
const base = process.env.URL || 'http://localhost:4173/'
for (const mobile of [false, true]) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1600, height: 900 }
  const profile = mobile ? 'mobil' : 'masaustu'
  const context = await browser.newContext({
    viewport,
    isMobile: mobile,
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    permissions: [],
  })
  const page = await context.newPage()
  const wait = (ms) => page.waitForTimeout(ms)
  const key = (k) => page.keyboard.press(k)
  const screenshot = async (name) =>
    page.screenshot({ path: dest + '/' + profile + '-' + name + '.png' })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (['warning', 'error'].includes(e.type())) errors.push(e.text())
  })
  await page.goto(base)
  await page.waitForSelector('.mic:enabled')
  const info = await page.evaluate(() => {
    const g = document.querySelector('canvas').getContext('webgl2')
    return [
      g.getParameter(g.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      g.drawingBufferWidth,
      g.drawingBufferHeight,
    ]
  })
  await wait(850)
  await screenshot('01-saglam')
  await key('d')
  await wait(850)
  const fps = () => page.locator('.stats dd').last().textContent()
  const idle = await fps()
  await key('d')
  if (mobile) {
    await page.getByText('Demo', { exact: true }).tap()
    await page.getByText('İlk kırılma', { exact: false }).tap()
  } else {
    await page.locator('.demo').click()
    assert(!/Masa darbesi|Fısıltı/.test(await page.locator('.options').innerText()))
    await screenshot('menu')
    await key('f')
  }
  await wait(950)
  await screenshot('02-ilk')
  await key('h')
  await wait(300)
  await screenshot('kirilma')
  await key('Space')
  await wait(480)
  await key('Space')
  await wait(170)
  await key('h')
  await screenshot('03-dagilma')
  await key('d')
  const active = await fps()
  const state = () =>
    page
      .locator('aside dt')
      .filter({ hasText: /^Heykel$/ })
      .evaluate((dt) => dt.nextElementSibling.textContent)
  assert.equal(await state(), 'Duraklatıldı')
  await key('Space')
  await wait(1500)
  assert.equal(await state(), 'Onarım')
  await key('2')
  await wait(320)
  assert.equal(await state(), 'Onarım')
  await wait(3500)
  assert.equal(await state(), 'Altın dikiş')
  await key('d')
  await screenshot('04-onarim')
  await key('r')
  await wait(650)
  await key('d')
  for (const k of ['1', '3']) {
    await key(k)
    await wait(200)
    assert.equal(await state(), 'Sağlam')
  }
  await key('2')
  await wait(600)
  assert.equal(await state(), 'Konuşma')
  await key('d')
  await screenshot('konusma')
  await key('4')
  await wait(320)
  await screenshot('siklatma')
  await key('f')
  await key('h')
  await page.mouse.move(viewport.width * 0.35, viewport.height * 0.55)
  await page.mouse.down()
  await page.mouse.move(viewport.width * 0.555, viewport.height * 0.51, { steps: 15 })
  await page.mouse.up()
  await wait(600)
  await screenshot('yan')
  await key('h')
  await key('r')
  await page.locator('.mic').click()
  await page.locator('[role=alert]').waitFor({ timeout: 4000 })
  console.log(profile, await page.locator('[role=alert]').innerText())
  await page.locator('.demo').click()
  await page.getByText('Alkış', { exact: false }).first().click()
  await key('d')
  await wait(1500)
  const peak = await fps()
  console.log({ idle, active, peak, info, profile, errors })
  results.push({ info, profile, viewport, idle, active, peak })
  await context.close()
}
await browser.close()
writeFileSync('test-results/browser.json', JSON.stringify({ results, errors }, null, 2))
assert.deepEqual(errors, [])
