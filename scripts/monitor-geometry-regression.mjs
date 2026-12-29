import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { chromium } from 'playwright'

// Mount the actual routed applications and all their CSS. Only the display
// toggle API is exposed for the test; no user account, deployment or server.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import './src/main'
    import { setInstructorMonitorDisplay } from './src/edumon/monitorDisplayActions'
    window.showMonitor = setInstructorMonitorDisplay
  ` },
  bundle: true, write: false, format: 'iife', outdir: 'monitor-test',
  jsx: 'automatic', external: ['/NIBP.svg'], loader: { '.png': 'dataurl', '.webp': 'dataurl' },
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
})
const file = extension => bundle.outputFiles.find(f => f.path.endsWith(extension)).text
const js = file('.js')
const css = file('.css')
const browser = await chromium.launch()
const origin = 'https://monitor.test'
const room = 'a'.repeat(64)
const remote = { sequence: 0 }
const sizes = [[1440, 900], [1024, 768], [768, 1024], [390, 844], [844, 390], [360, 800]]

async function open(path, role) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', err => console.error(err))
  if (role) {
    await page.addInitScript(({ room, role }) => {
      const credentials = role === 'instructor' ? { session: 'b'.repeat(64) } : { claim: 'c'.repeat(64) }
      sessionStorage.setItem('loppjusim-v3-' + role, JSON.stringify({ room, ...credentials }))
    }, { room, role })
  }
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/app.css') return route.fulfill({ contentType: 'text/css', body: css })
    if (url.pathname === '/app.js') return route.fulfill({ contentType: 'text/javascript', body: js })
    if (url.pathname.startsWith('/api/session-v3/')) {
      const { snapshot, sequence } = route.request().postDataJSON() ?? {}
      if (url.pathname.endsWith('/publish') && snapshot) Object.assign(remote, { sequence, snapshot })
      return route.fulfill({ json: { ...remote, writer: 'host', online: true, candidate: 'Candidate' } })
    }
    if (route.request().resourceType() === 'document') {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' })
    }
    return route.fulfill({ status: 503, json: {} })
  })
  await page.goto(origin + path + (role ? '?simulation=' + role : ''))
  await page.locator('.monitor-rows .waveform-card').first().waitFor()
  return page
}

async function geometry(page, expected) {
  await page.locator('.monitor-rows .waveform-card').first().waitFor()
  const result = await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const root = document.querySelector('.monitor-rows')
    const visible = selector => [...root.querySelectorAll(selector)].filter(el => el.getClientRects().length)
    const getRows = (selector, prefix) => visible(selector).map(el => {
      const { top, bottom, height, width } = el.getBoundingClientRect()
      const key = el.dataset.monitorSignal ?? [...el.classList].find(name => name.startsWith(prefix) && name !== 'edumon-value-panel')?.slice(prefix.length)
      return { key, top, bottom, height, width }
    }).sort((a, b) => a.top - b.top)
    return {
      mv: root.classList.contains('screen-body'),
      traces: getRows('.waveform-card', 'edumon-trace-'),
      readings: getRows('.edumon-value-panel, .mv-reading-band', 'edumon-value-'),
      labels: visible('.metric > span, .gas-metric-item > span').map(el => el.textContent).sort(),
      height: root.getBoundingClientRect().height, width: innerWidth,
    }
  })
  const { mv, traces, readings, height, width } = result
  const context = page.url() + ' @ ' + width
  assert.deepEqual(traces.map(row => row.key), expected, context)
  assert.equal(readings.length, traces.length, context)
  if (mv) {
    assert.deepEqual(result.labels, ['Ppeak', 'PEEP', 'Pmean', 'VTe', 'RR', 'MV', 'I:E measured', 'EtCO₂', 'SpO₂'].sort())
  }
  const expectedHeight = mv
    ? (width <= 680 ? (traces.length === 4 ? 132 : 135) : (traces.length === 4 ? 120 : 170))
    : (height - 8) / Math.max(3, traces.length)
  for (const [i, trace] of traces.entries()) {
    const reading = readings[i]
    const message = context + ' ' + trace.key + ': ' + JSON.stringify({ trace, reading })
    assert.ok(trace.width > 0 && reading.width > 0 && trace.height > 0, message)
    assert.equal(reading.key, trace.key === 'oesophagealPressure' ? undefined : trace.key, message)
    assert.deepEqual([reading.top, reading.bottom, reading.height], [trace.top, trace.bottom, trace.height], message)
    assert.ok(Math.abs(trace.height - expectedHeight) < 0.02, message)
    if (i) assert.ok(trace.top >= traces[i - 1].bottom, message)
  }
  return traces.map(row => row.height)
}

async function exercise(page, signals) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const before = await geometry(page, signals)
    // Inject presentation-only changes, including the widest numeric strings
    // and a real alarm highlight class. No physiological or alarm inputs.
    await page.evaluate(() => {
      for (const value of document.querySelectorAll('.metrics-panel strong')) {
        value.textContent = '188/139'
        value.closest('.metric').classList.add('metric-alarm-red')
      }
    })
    assert.deepEqual(await geometry(page, signals), before)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const selector of ['.top-simulation-pause', '.freeze-button']) {
    const control = page.locator(selector).first()
    if (await control.isVisible() && await control.isEnabled()) {
      await control.click()
      await geometry(page, signals)
      await control.click()
      await geometry(page, signals)
    }
  }
}

async function edumon(path, role) {
  const page = await open(path, role)
  const base = ['ecg', 'spo2']
  const all = ['ecg', 'art', 'spo2', 'capnography', 'bis']
  if (!role) {
    await page.locator('.edumon-trace-capnography').waitFor({ state: 'attached' })
    for (const mask of [0, 4, 6, 2, 3, 1, 5, 7]) {
      await page.evaluate(mask => {
        for (const [i, name] of ['inv-bp', 'capnography', 'bis'].entries()) {
          window.showMonitor('monitor-' + name, Boolean(mask & (1 << i)))
        }
        window.showMonitor('monitor-temp', Boolean(mask & 1))
      }, mask)
      const keys = all.filter((_, i) => [true, mask & 1, true, mask & 2, mask & 4][i])
      await page.waitForFunction(count => document.querySelectorAll('.edumon-trace').length &&
        [...document.querySelectorAll('.edumon-trace')].filter(el => el.offsetHeight).length === count, keys.length)
      await geometry(page, keys)
    }
    await exercise(page, all)
    await page.evaluate(() => document.documentElement.setAttribute('data-edumon-invasive-bp-visible', 'false'))
    await geometry(page, all.filter(key => key !== 'art'))
  } else {
    await exercise(page, base)
  }
  await page.reload()
  await geometry(page, base)
  console.log('Geometry passed:', path, role ?? 'standalone')
  await page.context().close()
}

async function mv() {
  const page = await open('/eduvent')
  const options = page.locator('.waveform-options-bar')
  const third = options.locator('select').first()
  const fourth = options.locator('select').nth(1)
  await exercise(page, ['pressure', 'flow', 'volume'])
  await options.locator('button').click()
  await exercise(page, ['pressure', 'flow', 'volume', 'co2'])
  await third.selectOption('co2')
  await fourth.selectOption('volume')
  await geometry(page, ['pressure', 'flow', 'co2', 'volume'])
  await page.reload()
  await geometry(page, ['pressure', 'flow', 'co2', 'volume'])
  await options.locator('button').click()
  await geometry(page, ['pressure', 'flow', 'co2'])
  await third.selectOption('oesophagealPressure')
  await geometry(page, ['pressure', 'flow', 'oesophagealPressure'])
  await options.locator('button').click()
  await geometry(page, ['pressure', 'flow', 'oesophagealPressure', 'volume'])
  await fourth.selectOption('co2')
  await geometry(page, ['pressure', 'flow', 'oesophagealPressure', 'co2'])
  console.log('Geometry passed: MV')
  await page.context().close()
}

try {
  await edumon('/edumon/ana')
  await edumon('/edumon/icu')
  await edumon('/edumon/ana', 'instructor')
  await edumon('/edumon/ana', 'candidate')
  await mv()
} finally {
  await browser.close()
}
