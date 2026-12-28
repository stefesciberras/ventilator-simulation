import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

// Exercise the real Patient controls and the V3 client with a deterministic clock.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import {createRoot} from 'react-dom/client'
    import {act} from 'react'
    import {EdumonApp} from './src/edumon/EdumonApp'
    import {supabase} from './src/session/supabase'
    import {fetchStandaloneSessionLogEntries} from './src/teaching/session/sessionLog'
    const root = createRoot(document.querySelector('#root'))
    window.fixture = {
      act,
      mount: () => root.render(<EdumonApp/>), unmount: () => root.unmount(),
      entries: () => fetchStandaloneSessionLogEntries('anaesth'),
      auth: () => { supabase.auth.getSession = async () => ({data: {session: {access_token: 'test'}}}) },
    }
  ` },
  write: false, bundle: true, jsx: 'automatic', platform: 'browser', format: 'iife',
  loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl' },
  define: { 'import.meta.env': '{}' },
})

const room = 'a'.repeat(64)
async function monitor(role, remote, stored = {}) {
  const url = 'https://test.invalid/edumon/ana' + (role ? '?simulation=' + role : '')
  const { window: w } = new JSDOM('<div id="root"></div>', { url, runScripts: 'outside-only', pretendToBeVisual: true })
  Object.assign(w.sessionStorage, stored)
  if (role === 'instructor') w.sessionStorage.setItem('loppjusim-v3-instructor', JSON.stringify({ room, session: 'b'.repeat(64) }))
  if (role === 'candidate') w.sessionStorage.setItem('loppjusim-v3-candidate', JSON.stringify({ room, claim: 'c'.repeat(64) }))
  // Keep the simulation clock deterministic and prevent external requests.
  let clock = 0
  Object.defineProperty(w.performance, 'now', { value: () => clock })
  let frames = new Map()
  let frameId = 0
  w.requestAnimationFrame = fn => { frames.set(++frameId, fn); return frameId }
  w.cancelAnimationFrame = id => frames.delete(id)
  w.fetch = async (url, init) => {
    if (!String(url).startsWith('/api/session-v3/')) return new Response('{}', { status: 503 })
    const { snapshot, sequence } = JSON.parse(init.body)
    const action = url.split('/').pop()
    if (action === 'publish' && snapshot) Object.assign(remote, { snapshot, sequence })
    const reply = { ...remote, writer: 'host', online: true, candidate: 'Candidate' }
    return new Response(JSON.stringify(reply))
  }
  w.structuredClone = structuredClone
  w.TextEncoder = TextEncoder
  w.TextDecoder = TextDecoder
  w.MessageChannel = class {
    port1 = {}
    port2 = { postMessage: () => queueMicrotask(() => this.port1.onmessage()) }
  }
  Object.defineProperty(w.crypto, 'subtle', { value: webcrypto.subtle })
  w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({ measureText: () => ({ width: 25 }) }, { get: (t, k) => t[k] ?? (() => {}) })
  w.ResizeObserver = class { observe() {} disconnect() {} }
  w.IntersectionObserver = w.ResizeObserver
  w.scrollTo = () => {}
  w.IS_REACT_ACT_ENVIRONMENT = true
  w.eval(bundle.outputFiles[0].text)
  const { act, auth, mount, unmount, entries } = w.fixture
  if (role === 'instructor') auth()
  const wait = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
  await act(async () => { mount() })
  await wait(35)
  const reading = () => w.document.querySelector('.edumon-value-art').textContent
  const systolic = () => Number(w.document.querySelector('.edumon-value-art .edumon-value-main').textContent.split('/')[0])
  const couple = () => act(async () => { input('Couple pressures').click() })
  const input = label => Array.from(w.document.querySelectorAll('label')).find(el => el.textContent.startsWith(label))?.querySelector('input, select')
  const change = (label, value) => act(async () => {
    const field = input(label)
    const proto = field.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, String(value))
    field.dispatchEvent(new w.Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const advance = async ticks => {
    for (let i = 0; i < ticks; i++) await act(async () => {
      clock += 100
      const current = frames
      frames = new Map()
      for (const fn of current.values()) fn(clock)
    })
  }
  const labels = ['Heart rate', 'Systolic pressure', 'Diastolic pressure', 'SpO₂ ceiling', 'Peripheral perfusion', 'Temperature']
  const values = () => labels.map(label => Number(input(label)?.value))
  const captions = () => labels.map(label => input(label).closest('label').querySelector('b').textContent)
  return { input, change, wait, advance, values, entries: () => Array.from(entries()), reading, systolic, captions, couple,
    async close() {
      const storage = { ...w.sessionStorage }
      await act(async () => unmount())
      w.close()
      return storage
    },
  }
}

// A second edit during the ramp must not copy the intermediate reading into the target.
const standalone = await monitor()
assert.deepEqual(standalone.values(), [78, 122, 68, 98, 1, 37])
await standalone.change('Transition time', 10)
await standalone.change('Systolic pressure', 170)
await standalone.advance(10)
assert.deepEqual(standalone.values(), [78, 170, 68, 98, 1, 37])
assert.ok(standalone.systolic() > 122 && standalone.systolic() < 170)
await standalone.change('Diastolic pressure', 85)
await standalone.change('SpO₂ ceiling', 87)
await standalone.change('Peripheral perfusion', 0.4)
await standalone.advance(5)
assert.deepEqual(standalone.values(), [78, 170, 85, 87, 0.4, 37])
await standalone.couple()
await standalone.change('Systolic pressure', 200)
await standalone.advance(2)
assert.deepEqual(standalone.values(), [78, 200, 94, 87, 0.4, 37])
await standalone.change('Diastolic pressure', 84)
assert.deepEqual(standalone.values(), [78, 197, 84, 87, 0.4, 37])
await standalone.couple()
await standalone.change('Systolic pressure', 40)
assert.deepEqual(standalone.values(), [78, 85, 84, 87, 0.4, 37])
await standalone.change('Diastolic pressure', 140)
assert.deepEqual(standalone.values(), [78, 85, 84, 87, 0.4, 37])
await standalone.change('Transition time', 0)
await standalone.change('Temperature', 36.5)
assert.equal(standalone.values()[5], 36.5)
await standalone.close()

// The room receives the selected values, while both monitors continue to sample the patient.
const remote = { sequence: 0 }
const host = await monitor('instructor', remote)
await host.change('Transition time', 10)
await host.change('Heart rate', 110)
await host.change('Systolic pressure', 185)
await host.advance(15)
assert.deepEqual(host.values(), [110, 185, 68, 98, 1, 37])
assert.ok(host.systolic() > 122 && host.systolic() < 185)
await host.change('Diastolic pressure', 87)
await host.change('SpO₂ ceiling', 86)
await host.change('Peripheral perfusion', 0.5)
await host.advance(5)
await host.wait(800)
const targets = [110, 185, 87, 86, 0.5, 37]
assert.deepEqual(host.values(), targets)
const { heartRate, systolicPressure, diastolicPressure, spo2, peripheralPerfusion, temperatureC } = remote.snapshot.patient
assert.deepEqual([heartRate, systolicPressure, diastolicPressure, spo2, peripheralPerfusion, temperatureC], targets)
assert.equal(remote.snapshot.transition, 10)
const logged = host.entries().filter(row => row.category === 'settings')
assert.equal(logged.length, 1)
assert.equal(logged[0].actor_role, 'instructor')
assert.ok(Number.isFinite(logged[0].simulation_time_seconds))
assert.deepEqual(Array.from(logged[0].details.changes, c => c.path), [
  'patient.spo2', 'patient.peripheralPerfusion', 'patientTransitionSeconds',
])
assert.deepEqual(host.captions(), ['110', '185', '87', '86%', '0.5', '37.0 °C'])
const refreshed = await monitor('instructor', remote, await host.close())
assert.deepEqual(refreshed.values(), targets)
assert.deepEqual(refreshed.entries().filter(row => row.category === 'settings').map(row => row.id), logged.map(row => row.id))
await refreshed.advance(12)
assert.equal(refreshed.reading(), 'ART185/87mmHgMAP 120')
assert.deepEqual(refreshed.values(), targets)
await refreshed.close()
const candidate = await monitor('candidate', remote)
assert.equal(candidate.input('Systolic pressure'), undefined)
await candidate.advance(12)
assert.equal(candidate.reading(), 'ART185/87mmHgMAP 120')
await candidate.close()
console.log('Anaesth Patient targets: standalone, linked transitions, independent and coupled pressure limits, oxygenation, refresh, candidate access and logging passed.')
