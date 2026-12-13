import './output.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
const browser = await chromium.launch({ channel: 'chrome', args: ['--mute-audio'] })
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (e) => {
    if (['warning', 'error'].includes(e.type())) errors.push(e.text())
  })
  await page.goto(process.env.URL || 'http://localhost:4173/')
  await page.waitForSelector('.mic:enabled')
  const key = (k) => page.keyboard.press(k)
  await key('d')
  await page.waitForTimeout(850)
  const runs = []
  function summarize(dt) {
    const a = [...dt].sort((a, b) => a - b),
      mean = a.reduce((s, v) => s + v) / a.length
    return {
      samples: a.length,
      mean,
      p50: a[Math.floor(a.length * 0.5)],
      p95: a[Math.floor(a.length * 0.95)],
      max: a.at(-1),
      fps: 1000 / mean,
    }
  }
  for (let i = 0; i < 10; i++) {
    await page.evaluate(() => {
      window.timing = { dt: [], stages: [] }
      let t0, prev
      function frame(t) {
        const state = document.querySelector('aside dd:nth-last-of-type(2)').textContent
        if (!t0) t0 = t
        if (timing.stages.at(-1)?.state !== state) timing.stages.push({ state, ms: Math.round(t - t0) })
        if (t - t0 < 1450 && prev) timing.dt.push(t - prev)
        prev = t
        if (t - t0 < 5300) requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    await key('5')
    await page.waitForTimeout(5400)
    const run = await page.evaluate(() => timing)
    console.log(
      i + 1,
      run.stages.map((x) => x.state),
      summarize(run.dt).fps.toFixed(1),
    )
    runs.push(run)
    assert(
      run.stages.some((s) => s.state === 'Dağılma') &&
        run.stages.some((s) => s.state === 'Onarım') &&
        run.stages.at(-1).state === 'Altın dikiş',
    )
  }
  const timings = summarize(runs.flatMap((r) => r.dt))
  console.log({ timings, errors })
  await key('r')
  await page.locator('input[type=file]').setInputFiles('tests/fixtures/recordings-demo.wav')
  await page.waitForSelector('aside small')
  const file = await page.evaluate(async () => {
    const list = []
    for (let i = 0; i < 150; i++) {
      if (!document.querySelector('aside small')) break
      const data = Object.fromEntries(
        [...document.querySelectorAll('aside dt')].map((el) => [
          el.textContent,
          el.nextElementSibling.textContent,
        ]),
      )
      list.push(data)
      await new Promise((res) => setTimeout(res, 105))
    }
    return list
  })
  writeFileSync(
    'test-results/cycles.json',
    JSON.stringify({ browser: browser.version(), timings, runs, errors, file }, null, 2),
  )
  console.log([...new Set(file.map((s) => s.Olay))], file.at(-1))
  assert.deepEqual(errors, [])
  assert(file.some((e) => e.Olay === 'Alkış') && file.at(-1).Heykel === 'Altın dikiş')
} finally {
  await browser.close()
}
