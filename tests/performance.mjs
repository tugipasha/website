// Repeatable production test. Uses its own preview server and a disposable
// Chrome context. Never opens a microphone or connects to a user's browser.
import { chromium } from 'playwright'
import { preview } from 'vite'
import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
const out = process.env.PERF_DIR || 'perf-results'
mkdirSync(out, { recursive: true })
const server = await preview({
  configFile: false,
  root: process.cwd(),
  preview: { host: '127.0.0.1', port: 4375, open: false },
  logLevel: 'error',
})
const url = server.resolvedUrls.local[0]
let b
const reports = {}
try {
  b = await chromium.launch({
    channel: process.env.CHANNEL || 'chrome',
    args: ['--mute-audio', ...(process.env.SOFTWARE === '1' ? ['--use-angle=swiftshader'] : [])],
  })
  for (const [label, width, height, dpr] of [
    ['retina', 1600, 900, 2],
    ['desktop', 1920, 1080, 1],
    ['mobile', 390, 844, 3],
    ['compact', 1280, 720, 1],
  ]) {
    if (label === 'compact' && !process.env.PROFILES) continue
    if (process.env.PROFILES && !process.env.PROFILES.split(',').includes(label)) continue
    const page = await b.newPage({
      viewport: { width, height },
      deviceScaleFactor: dpr,
      hasTouch: label === 'mobile',
      isMobile: label === 'mobile',
    })
    if (process.env.CPU) {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.CPU) })
    }
    const errors = [],
      warnings = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
      if (m.type() === 'warning') warnings.push(m.text())
    })
    await page.addInitScript((syncGPU) => {
      const stat = (window.drawing = { calls: 0, tris: 0, first: 0, drawn: 0, tasks: [], costs: [] })
      new PerformanceObserver((l) => {
        for (const x of l.getEntries())
          stat.tasks.push([Math.round(x.startTime), Math.round(x.duration)])
      }).observe({ type: 'longtask', buffered: true })
      // Optional diagnostic only. Force the GL work to finish by reading one
      // pixel after each application draw. Its latency includes the readback.
      if (syncGPU) {
        const frame = requestAnimationFrame.bind(window)
        const pixel = new Uint8Array(4)
        let context
        window.requestAnimationFrame = (fn) =>
          frame((t) => {
            const prev = stat.calls,
              start = performance.now()
            fn(t)
            if (stat.calls !== prev) {
              context ||= document.querySelector('canvas').getContext('webgl2')
              context.readPixels(0, 0, 1, 1, context.RGBA, context.UNSIGNED_BYTE, pixel)
              stat.costs.push(performance.now() - start)
            }
          })
      }
      for (const key of ['drawElements', 'drawArrays']) {
        const fn = WebGL2RenderingContext.prototype[key]
        WebGL2RenderingContext.prototype[key] = function (...args) {
          const result = fn.apply(this, args)
          stat.calls++
          stat.tris += (key === 'drawElements' ? args[1] : args[2]) / 3
          if (!stat.first) {
            stat.first = performance.now()
            requestAnimationFrame(() => {
              stat.drawn = performance.now()
            })
          }
          return result
        }
      }
    }, process.env.SYNC_GPU === '1')
    await page.goto(url + (process.env.QUALITY ? '?quality=' + process.env.QUALITY : ''))
    await page.waitForFunction(() => window.drawing.drawn > 0 && document.querySelector('.mic:enabled'))
    const info = await page.evaluate(() => {
      const canvas = document.querySelector('canvas'),
        gl = canvas.getContext('webgl2')
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      return {
        gpu: ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL),
        width: canvas.width,
        height: canvas.height,
        msaa: gl.getParameter(gl.SAMPLES),
        first: Math.round(drawing.first),
        drawn: Math.round(drawing.drawn),
      }
    })
    const sample = async (key, ms, orbit = false) =>
      page.evaluate(
        async ({ key, ms, orbit }) => {
          const raf = () => new Promise((r) => requestAnimationFrame(r))
          const canvas = document.querySelector('canvas')
          let last = await raf(),
            start = last,
            calls = drawing.calls,
            tris = drawing.tris
          const frames = [],
            dims = new Set()
          drawing.costs.length = 0
          if (key) {
            const random = Math.random
            try {
              Math.random = () => 0.36
              window.dispatchEvent(new KeyboardEvent('keydown', { key }))
            } finally {
              Math.random = random
            }
          }
          while (last - start < ms) {
            if (orbit)
              canvas.dispatchEvent(
                new PointerEvent('pointermove', {
                  pointerId: 1,
                  clientX: innerWidth * (0.42 + 0.22 * Math.sin((last - start) * 0.003)),
                  clientY: innerHeight * (0.47 + 0.1 * Math.sin((last - start) * 0.004)),
                }),
              )
            const t = await raf()
            const draws = drawing.calls - calls
            if (t > last) frames.push({ dt: t - last, draws, tris: drawing.tris - tris })
            last = t
            calls = drawing.calls
            tris = drawing.tris
            dims.add(canvas.width + 'x' + canvas.height)
          }
          const gaps = frames.map((x) => x.dt).sort((a, b) => a - b)
          const rendered = frames.filter((x) => x.draws),
            count = rendered.length
          const n = (v) => Math.round(v * 10) / 10
          const indices = rendered.map((x) => x.tris).sort((a, b) => a - b)
          const cost = drawing.costs.slice().sort((a, b) => a - b)
          return {
            ...(cost.length
              ? {
                  cost50: n(cost[Math.floor(cost.length * 0.5)]),
                  cost95: n(cost[Math.floor(cost.length * 0.95)]),
                }
              : {}),
            ms: n(last - start),
            renders: count,
            drawFPS: n((count * 1000) / (last - start)),
            p50: n(gaps[Math.floor(gaps.length * 0.5)]),
            p95: n(gaps[Math.floor(gaps.length * 0.95)]),
            max: n(gaps.at(-1)),
            over33: gaps.filter((t) => t > 33.5).length,
            triangles: indices[Math.floor(indices.length * 0.5)] || 0,
            dimensions: [...dims],
          }
        },
        { key, ms, orbit },
      )
    const stages = {}
    const shot = async (name) => {
      if (process.env.SHOTS)
        await page.screenshot({ path: resolve(out, label + '-' + name + '.png'), scale: 'css' })
    }
    const wait = (ms) => page.waitForTimeout(ms)
    await wait(650)
    await shot('start')
    stages.idle = await sample('', 1100)
    await page.mouse.move(width * 0.42, height * 0.47)
    await page.mouse.down()
    stages.orbit = await sample('', 1300, true)
    await page.mouse.up()
    await page.keyboard.press('0')
    await wait(760)
    stages.speech = await sample('2', 1550)
    await page.keyboard.press('r')
    await wait(310)
    stages.flight = await sample('5', 1460)
    stages.repair = await sample('', 3400)
    await wait(650)
    await shot('healed')
    stages.rest = await sample('', 800)
    await page.keyboard.press('r')
    await page.keyboard.press('f')
    await wait(450)
    await shot('fracture')
    stages.paused = await sample('', 750)
    const more = await page.evaluate(() => ({
      longtasks: drawing.tasks,
      assets: performance
        .getEntriesByType('resource')
        .filter((e) => e.name.startsWith('http'))
        .map((e) => [new URL(e.name).pathname, e.decodedBodySize, Math.round(e.responseEnd)]),
    }))
    reports[label] = {
      browser: b.version(),
      viewport: [width, height],
      cpuThrottle: Number(process.env.CPU || 1),
      dpr,
      ...info,
      ...more,
      stages,
      errors,
      warnings,
    }
    writeFileSync(resolve(out, 'performance.json'), JSON.stringify(reports, null, 2) + '\n')
    console.log(label, info)
    console.table(stages)
    console.log({ errors, warnings: warnings.slice(0, 2), long: more.longtasks.slice(0, 8) })
    await page.close()
    assert.deepEqual(errors, [])
    assert.equal(stages.idle.renders, 0)
    assert.equal(stages.paused.renders, 0)
    if (!process.env.SOFTWARE) assert.equal(stages.rest.renders, 0)
    assert(stages.flight.triangles < 550000)
    assert(stages.speech.renders > 0 && stages.flight.renders > 0 && stages.orbit.renders > 0)
  }
} finally {
  await b?.close()
  await server.close()
}
