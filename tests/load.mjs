import { chromium } from 'playwright'
import { preview } from 'vite'
import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
const server = await preview({
  configFile: false,
  root: process.cwd(),
  preview: { host: '127.0.0.1', port: 4327, open: false },
  logLevel: 'error',
})
const url = server.resolvedUrls.local[0]
const dest = process.env.PERF_DIR || 'perf-results'
const b = await chromium.launch({ channel: process.env.CHANNEL || 'chrome', args: ['--mute-audio'] })
try {
  const results = []
  for (const mbps of [0, 0, 0, 12]) {
    const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })
    const net = await p.context().newCDPSession(p)
    await net.send('Network.enable')
    await net.send('Network.setCacheDisabled', { cacheDisabled: true })
    if (mbps)
      await net.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 60,
        downloadThroughput: mbps * 125000,
        uploadThroughput: mbps * 125000,
      })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (['warning', 'error'].includes(m.type())) errors.push(m.text())
    })
    await p.addInitScript(() => {
      const original = WebGL2RenderingContext.prototype.drawElements
      WebGL2RenderingContext.prototype.drawElements = function (...args) {
        const value = original.apply(this, args)
        if (!window.submitted) {
          window.submitted = performance.now()
          requestAnimationFrame(() => {
            window.firstScene = performance.now()
          })
        }
        return value
      }
    })
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await p.waitForFunction(
      () => window.firstScene > 0 && document.querySelector('.mic:enabled'),
      null,
      { timeout: 60000 },
    )
    await p.waitForTimeout(150)
    const data = await p.evaluate(() => {
      const assets = [
        ...performance.getEntriesByType('navigation'),
        ...performance.getEntriesByType('resource'),
      ].filter((e) => e.name.startsWith('http'))
      return {
        firstFrame: Math.round(window.firstScene),
        requests: assets.length,
        bytes: assets.reduce((a, b) => a + b.encodedBodySize, 0),
        networkEnd: Math.round(Math.max(...assets.map((e) => e.responseEnd))),
      }
    })
    results.push({ mbps, latency: mbps ? 60 : 0, ...data, errors })
    console.log(results.at(-1))
    await p.close()
    assert.deepEqual(errors, [])
  }
  mkdirSync(dest, { recursive: true })
  writeFileSync(resolve(dest, 'load.json'), JSON.stringify(results, null, 2) + '\n')
} finally {
  await b.close()
  await server.close()
}
