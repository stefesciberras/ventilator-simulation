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
    import {setInstructorMonitorDisplay} from './src/edumon/monitorDisplayActions'
    import {activateAction} from './src/edusim/actions/ActionRuntime'
    import {FALLBACK_ANA_ACTIONS} from './src/edumon/EdumonActionsPanel'
    import {createStaticEdumonScenario} from './src/edumon/scenarioTypes'
    import {DEFAULT_MONITOR_STATE} from './src/edumon/types'
    import {supabase} from './src/session/supabase'
    import {fetchStandaloneSessionLogEntries} from './src/teaching/session/sessionLog'
    const root = createRoot(document.querySelector('#root'))
    window.fixture = {
      act,
      mount: () => root.render(<EdumonApp/>), unmount: () => root.unmount(),
      entries: () => fetchStandaloneSessionLogEntries('anaesth'),
      showTemperature: () => setInstructorMonitorDisplay('monitor-temp', true),
      atropine: () => activateAction(FALLBACK_ANA_ACTIONS.find(action => action.id === 'atropine')),
      // Stub only the account and scenario service, not the launcher or runtime.
      scenario: assignment => {
        const patient = { ...DEFAULT_MONITOR_STATE, heartRate: 120, systolicPressure: 140,
          diastolicPressure: 80, spo2: 92, peripheralPerfusion: 0.6, temperatureC: 35.8 }
        const scenario = createStaticEdumonScenario('case-1', 'Case', {
          patient, simulationPaused: false, simulationSpeed: 1, monitoring: { temperature: true },
        })
        scenario.supportedModes = ['standalone', 'teaching', 'self-directed']
        const stage = scenario.definition.stages[0]
        stage.transition = { mode: 'linear', durationSeconds: 5 }
        stage.transitionOverrides = { temperatureC: { mode: 'linear', durationSeconds: 3 } }
        stage.appliedVariableIds = ['heartRate', 'systolicPressure', 'diastolicPressure',
          'spo2', 'peripheralPerfusion', 'temperatureC', 'monitorTemperature']
        stage.triggers = [{ type: 'time', seconds: 6 }]
        scenario.definition.stages.push({
          ...stage, id: 'case-1-stage-2', name: 'Recovery', triggers: [{ type: 'manual' }],
          transition: { mode: 'immediate' }, transitionOverrides: undefined,
          snapshot: { ...stage.snapshot, patient: { ...patient, heartRate: 90, temperatureC: 36.6 } },
        })
        const user = { id: 'test', is_anonymous: assignment, email: assignment ? undefined : 'test@example.invalid' }
        supabase.auth.getSession = async () => ({ data: { session: { user, access_token: 'test' } }, error: null })
        supabase.auth.getUser = async () => ({ data: { user }, error: null })
        supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } })
        if (assignment) {
          supabase.rpc = async name => ({ error: null, data: name === 'start_self_directed_run' ? [{
            run_id: 'run-1', assignment_id: 'assignment-1', title: 'Case',
            scenario: { envelopeVersion: 1, product: 'edumon-ana', scenario },
          }] : null })
        } else {
          const from = supabase.from.bind(supabase)
          supabase.from = table => {
            if (table !== 'instructor_presets') return from(table)
            const query = { select: () => query, eq: () => query, order: async () => ({
              error: null, data: [{ id: 'case-1', name: 'Case', scenario }],
            }) }
            return query
          }
        }
      },
      auth: () => { supabase.auth.getSession = async () => ({data: {session: {access_token: 'test'}}}) },
    }
  ` },
  // Observe the actual input to the existing five-beat measurement function.
  // A new page has no previous beats, so its displayed average can differ.
  plugins: [{ name: 'observe-patient', setup(build) {
    build.onLoad({ filter: /edumon[\/]monitorEngine\.ts$/ }, async ({ path }) => {
      const source = await (await import('node:fs/promises')).readFile(path, 'utf8')
      return { loader: 'ts', contents: source.replace(
        'function measurementsFor(state: MonitorPatientState): MonitorMeasurements {',
        'function measurementsFor(state: MonitorPatientState): MonitorMeasurements { window.effectivePatient = state;') }
    })
  } }],
  write: false, bundle: true, jsx: 'automatic', platform: 'browser', format: 'iife',
  loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl' },
  define: { 'import.meta.env': '{}' },
})

const room = 'a'.repeat(64)
const labels = ['Heart rate', 'Systolic pressure', 'Diastolic pressure', 'SpO₂ ceiling', 'Peripheral perfusion', 'Temperature']
async function monitor(role, remote, stored = {}, search = '') {
  const url = 'https://test.invalid/edumon/ana' + (role ? '?simulation=' + role : search)
  const { window: w } = new JSDOM('<div id="root"></div>', { url, runScripts: 'outside-only', pretendToBeVisual: true })
  const { local = {}, ...tab } = stored
  Object.assign(w.localStorage, local)
  Object.assign(w.sessionStorage, tab)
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
  // jsdom has no layout. The temperature portal requires a visible footer.
  w.HTMLElement.prototype.getBoundingClientRect = () => ({ width: 800, height: 100, left: 0, top: 0, right: 800, bottom: 100 })
  w.ResizeObserver = class { observe() {} disconnect() {} }
  w.IntersectionObserver = w.ResizeObserver
  w.scrollTo = () => {}
  w.IS_REACT_ACT_ENVIRONMENT = true
  w.eval(bundle.outputFiles[0].text)
  const { act, auth, mount, unmount, entries } = w.fixture
  if (role === 'instructor') auth()
  if (search) w.fixture.scenario(search.startsWith('?assignment='))
  const wait = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
  act(() => { mount() })
  await wait(35)
  if (search) await wait(0)
  // The same layout must be mounted for every role and scenario entry point.
  const layout = w.document.querySelector('.edumon-monitor-body.monitor-rows')
  assert.ok(layout?.querySelector(':scope > .waveforms') && layout.querySelector(':scope > .metrics-panel'),
    'the monitor must use shared row tracks in ' + (role ?? (search || 'standalone')))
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
  const values = () => labels.map(label => Number(input(label)?.value))
  const captions = () => labels.map(label => input(label).closest('label').querySelector('b').textContent)
  const temperature = () => Number(w.document.querySelector('.edumon-temperature-container strong')?.textContent)
  const pulse = () => Number(w.document.querySelector('.edumon-value-ecg .edumon-value-main').textContent)
  return {
    input, change, wait, advance, values, pulse, temperature, reading, systolic, captions, couple,
    effective: () => w.effectivePatient,
    entries: () => Array.from(entries()),
    showTemperature: () => act(async () => { w.fixture.showTemperature() }),
    atropine: () => act(async () => { w.fixture.atropine() }),
    async close() {
      w.dispatchEvent(new w.Event('pagehide'))
      const storage = { ...w.sessionStorage, local: { ...w.localStorage } }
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

// Keep the selected HR and temperature through a manual transition and a subsequent drug effect.
await standalone.showTemperature()
await standalone.change('Transition time', 0)
await standalone.change('Temperature', 36.5)
assert.equal(standalone.values()[5], 36.5)
await standalone.change('Transition time', 10)
await standalone.change('Heart rate', 110)
await standalone.change('Temperature', 35.8)
await standalone.advance(25)
assert.ok(standalone.pulse() > 78 && standalone.pulse() < 110)
assert.deepEqual(standalone.values(), [110, 85, 84, 87, 0.4, 35.8])
assert.deepEqual(standalone.captions(), ['110', '85', '84', '87%', '0.4', '35.8 °C'])
await standalone.advance(80)
assert.equal(standalone.values()[5], 35.8)
assert.equal(standalone.temperature(), 35.8)
await standalone.atropine()
await standalone.advance(115)
assert.ok(standalone.pulse() > 110)
assert.equal(standalone.values()[0], 110)
await standalone.close()

// The local manual ramp has no scenario checkpoint. A refresh within the
// same tab preserves it, but a new run does not inherit the previous target.
const localStart = await monitor()
await localStart.change('Transition time', 10)
await localStart.change('Heart rate', 140)
await localStart.advance(50)
const localPulse = localStart.pulse()
const fromLocal = await monitor(undefined, undefined, await localStart.close())
await fromLocal.advance(1)
assert.ok(fromLocal.pulse() >= localPulse && fromLocal.pulse() < 140)
assert.ok(Math.abs(fromLocal.effective().heartRate - 109.62) < 0.01)
assert.equal(fromLocal.values()[0], 140)
await fromLocal.advance(80)
assert.equal(fromLocal.pulse(), 140)
await fromLocal.close()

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
await host.change('Temperature', 35.8)
await host.advance(5)
await host.wait(800)
const targets = [110, 185, 87, 86, 0.5, 35.8]
assert.deepEqual(host.values(), targets)
const { heartRate, systolicPressure, diastolicPressure, spo2, peripheralPerfusion, temperatureC } = remote.snapshot.patient
assert.deepEqual([heartRate, systolicPressure, diastolicPressure, spo2, peripheralPerfusion, temperatureC], targets)
assert.equal(remote.snapshot.transition, 10)
const logged = host.entries().filter(row => row.category === 'settings')
assert.equal(logged.length, 1)
assert.equal(logged[0].actor_role, 'instructor')
assert.ok(Number.isFinite(logged[0].simulation_time_seconds))
assert.deepEqual(Array.from(logged[0].details.changes, c => c.path), [
  'patient.spo2', 'patient.peripheralPerfusion', 'patient.temperatureC', 'patientTransitionSeconds',
])
assert.deepEqual(host.captions(), ['110', '185', '87', '86%', '0.5', '35.8 °C'])
// The simulated room returns its clock alongside the target, as in V3.
// The original ramp begins at 9.5 seconds after the overlapping edits.
assert.equal(remote.snapshot.ramp.start.toFixed(1), '9.5')
assert.equal(remote.snapshot.ramp.duration, 10)
assert.equal(remote.snapshot.ramp.from.heartRate.toFixed(1), '82.8')
remote.clock = { revision: 1, generation: 0, speed: 1, paused: false, elapsedMs: 10000 }
const paused = { ...remote, snapshot: { ...remote.snapshot, paused: true },
  clock: { ...remote.clock, elapsedMs: 13500, paused: true } }
const held = await monitor('candidate', paused)
await held.advance(10)
const heldPatient = held.effective()
assert.ok(heldPatient.heartRate > 82.8 && heldPatient.heartRate < 110)
const resumed = await monitor('candidate', paused, await held.close())
await resumed.advance(20)
assert.equal(resumed.effective().heartRate, heldPatient.heartRate)
assert.equal(resumed.effective().spo2, heldPatient.spo2)
await resumed.close()
const recoveredHost = await monitor('instructor', paused)
await recoveredHost.advance(10)
assert.equal(recoveredHost.effective().heartRate, heldPatient.heartRate)
await recoveredHost.close()
const before = await monitor('candidate', remote)
await before.advance(1)
assert.ok(before.pulse() >= host.pulse() && before.pulse() < 110)
assert.ok(Math.abs(before.systolic() - host.systolic()) <= 2)
await before.advance(30)
const intermediate = before.pulse()
const bp = before.effective().systolicPressure
const hr = before.effective().heartRate
assert.ok(intermediate < 110 && intermediate > 78)
remote.clock = { ...remote.clock, revision: 2, elapsedMs: 13100 }
const after = await monitor('candidate', remote, await before.close())
await after.advance(1)
assert.ok(after.pulse() >= intermediate && after.pulse() < 110)
assert.ok(Math.abs(after.effective().systolicPressure - bp) <= 1)
assert.ok(Math.abs(after.effective().heartRate - hr) <= 0.5)
assert.equal(after.effective().temperatureC, 35.8)
await after.advance(62)
assert.ok(after.effective().heartRate < 110)
await after.advance(2)
assert.equal(after.effective().heartRate, 110)
await after.advance(34)
assert.equal(after.pulse(), 110)
assert.equal(after.reading(), 'ART185/87mmHgMAP 120')
await after.close()
remote.clock = { ...remote.clock, revision: 3, elapsedMs: 20000 }
const refreshed = await monitor('instructor', remote, await host.close())
assert.deepEqual(refreshed.values(), targets)
assert.deepEqual(refreshed.entries().filter(row => row.category === 'settings').map(row => row.id), logged.map(row => row.id))
await refreshed.advance(12)
assert.equal(refreshed.reading(), 'ART185/87mmHgMAP 120')
assert.deepEqual(refreshed.values(), targets)
await refreshed.close()
const candidate = await monitor('candidate', remote)
for (const label of labels) {
  assert.equal(candidate.input(label), undefined, 'Candidate must not see ' + label)
}
await candidate.advance(12)
assert.equal(candidate.reading(), 'ART185/87mmHgMAP 120')
await candidate.close()

// Classroom currently launches a local rehearsal. Remote starts a self-directed assignment.
for (const [mode, search] of [
  ['Classroom rehearsal', '?scenario=case-1&mode=standalone'],
  ['Remote assignment', '?assignment=ABCD1234'],
]) {
  let local = await monitor(undefined, undefined, {}, search)
  await local.advance(15)
  assert.deepEqual(local.values(), [120, 140, 80, 92, 0.6, 35.8], mode)
  assert.ok(local.pulse() > 78 && local.pulse() < 120, mode)
  assert.ok(local.systolic() > 122 && local.systolic() < 140, mode)
  assert.ok(local.temperature() > 35.8 && local.temperature() < 37, mode + ' temperature ramp')
  const intermediate = local.effective().heartRate
  local = await monitor(undefined, undefined, await local.close(), search.startsWith('?assignment') ? search : '')
  await local.advance(1)
  assert.ok(local.effective().heartRate >= intermediate && local.effective().heartRate < 120, mode + ' stage recovery')
  await local.advance(16)
  assert.equal(local.temperature(), 35.8, mode + ' temperature override ends first')
  assert.ok(local.effective().heartRate < 120, mode + ' HR is still changing')
  await local.advance(33)
  assert.deepEqual(local.values(), [90, 140, 80, 92, 0.6, 36.6], mode + ' stage progression')
  assert.equal(local.temperature(), 36.6, mode + ' second stage temperature')
  await local.change('Transition time', 10)
  await local.change('Heart rate', 105)
  await local.change('Temperature', 36.2)
  await local.advance(10)
  assert.deepEqual(local.values(), [105, 140, 80, 92, 0.6, 36.2], mode + ' manual edits')
  assert.deepEqual(local.captions(), ['105', '140', '80', '92%', '0.6', '36.2 °C'], mode)
  const beforeEditRecovery = local.effective().heartRate
  local = await monitor(undefined, undefined, await local.close(), search.startsWith('?assignment') ? search : '')
  await local.advance(1)
  assert.ok(local.effective().heartRate > beforeEditRecovery && local.effective().heartRate < 105, mode + ' manual recovery')
  await local.close()
}
console.log('Anaesth Patient targets: standalone, Simulation, Classroom rehearsal and Remote assignment passed.')
