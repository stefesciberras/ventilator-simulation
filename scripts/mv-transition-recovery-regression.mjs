import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

// Observe the inputs to the actual MV integrator, with deterministic ticks.
// Only the test bundle has the observation hook, not the production engine.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import {createRoot} from 'react-dom/client'
    import {act} from 'react'
    import {supabase} from './src/session/supabase'
    import App from './src/App'
    const root = createRoot(document.getElementById('root'))
    window.fixture = {act, supabase, mount: () => root.render(<App/>), unmount: () => root.unmount()}
  ` },
  plugins: [{ name: 'observe-mv', setup(build) {
    build.onLoad({ filter: /src[\/]App\.tsx$/ }, async ({ path }) => ({
      loader: 'tsx', contents: (await readFile(path, 'utf8')).replace(
        /((?:const initialSamples = advanceSimulation\(\s*simulationStateRef.current,\s*ventilator,\s*))(\w+(?:\.current)?),/,
        '$1(window.initialPatient = $2),').replace(
        'const nextSamples = advanceSimulation(', 'window.lastPatient = simulationPatient; const nextSamples = advanceSimulation(')
    }))
  } }],
  write: false, bundle: true, jsx: 'automatic', platform: 'browser', format: 'iife',
  loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl' },
  define: { 'import.meta.env': '{}' },
})

let launches = 0
async function simulator(stored = {}, scenario, search = '', localCase) {
  const { window: w } = new JSDOM('<div id="root"></div>', { url: 'https://test.invalid/mv' + (scenario ? '?assignment=ABCD1234' : search), runScripts: 'outside-only', pretendToBeVisual: true })
  Object.assign(w.sessionStorage, stored.tab)
  Object.assign(w.localStorage, stored.local)
  const timers = new Map()
  let id = 0
  w.setInterval = (fn, delay) => { timers.set(++id, { fn, delay }); return id }
  w.clearInterval = id => timers.delete(id)
  w.fetch = async () => new Response('{}', { status: 503 })
  w.MessageChannel = class {
    port1 = {}
    port2 = { postMessage: () => queueMicrotask(() => this.port1.onmessage()) }
  }
  w.structuredClone = structuredClone
  w.TextEncoder = TextEncoder
  w.TextDecoder = TextDecoder
  w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} })
  w.HTMLCanvasElement.prototype.getContext = () => new Proxy({ measureText: () => ({ width: 25 }) }, { get: (t, k) => t[k] ?? (() => {}) })
  w.ResizeObserver = class { observe() {} disconnect() {} }
  w.IntersectionObserver = w.ResizeObserver
  w.scrollTo = () => {}
  w.IS_REACT_ACT_ENVIRONMENT = true
  w.eval(bundle.outputFiles[0].text)
  const { act, mount, unmount, supabase } = w.fixture
  const user = { id: 'test', is_anonymous: !localCase, email: localCase ? 'test@example.invalid' : undefined }
  if (localCase) {
    const from = supabase.from.bind(supabase)
    supabase.from = table => {
      if (table !== 'instructor_presets') return from(table)
      const query = { select: () => query, eq: () => query, order: async () => ({
        error: null, data: [{ id: 'mv-case', name: 'Case', instructor_id: user.id, updated_at: 'revision-1', scenario: localCase }],
      }) }
      return query
    }
  }
  supabase.auth.getSession = async () => ({ data: { session: { user, access_token: 'test' } }, error: null })
  supabase.auth.getUser = async () => ({ data: { user }, error: null })
  supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } })
  const reports = []
  supabase.rpc = async (name, args) => {
    if (name === 'update_self_directed_run') reports.push({ ...args })
    return { error: null, data: name === 'start_self_directed_run' ? [{
      run_id: 'run-' + ++launches, assignment_id: 'assignment-1', title: 'Case', scenario,
    }] : [] }
  }
  await act(async () => mount())
  if (localCase) {
    for (let i = 0; i < 50 && !w.localStorage.getItem('loppjusim.scenario-runtime:/mv'); i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  }
  // A restored stage must finish applying before the first progress report.
  if (scenario) {
    for (let i = 0; i < 50 && !reports.length; i++) {
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) })
    }
    assert.ok(reports.length, 'Expected a stage report after assignment recovery')
  }
  const change = (label, value) => act(async () => {
    const field = [...w.document.querySelectorAll('label')].find(el => el.textContent.startsWith(label))?.querySelector('input, select')
    assert.ok(field, label)
    const proto = field.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, String(value))
    field.dispatchEvent(new w.Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  let tick = 0
  const advance = async ticks => {
    for (let i = 0; i < ticks; i++) await act(async () => {
      tick++
      for (const { fn, delay } of timers.values()) if (delay === 100 || (delay === 200 && tick % 2 === 0)) fn()
    })
  }
  const click = selector => act(async () => w.document.querySelector(selector).click())
  return { change, advance, click, reports,
    loadImage: () => act(async () => w.document.querySelector('.shared-scenario-media-modal img').dispatchEvent(new w.Event('load'))),
    scenario: () => JSON.parse(w.localStorage.getItem('loppjusim.scenario-runtime:/mv'))?.standalone, search: () => w.location.search, initial: () => w.initialPatient,
    target: () => Number([...w.document.querySelectorAll('label')].find(el => el.textContent.startsWith('Compliance')).querySelector('input').value),
    paused: () => w.document.querySelector('.top-simulation-pause').classList.contains('paused'),
    speed: () => Number(w.document.querySelector('.simulation-speed-control select').value), pressure: () => w.document.querySelector('.pressure-limit-card input').value, patient: () => w.lastPatient, async close() {
    w.dispatchEvent(new w.Event('pagehide'))
    const saved = { tab: { ...w.sessionStorage }, local: { ...w.localStorage } }
    await act(async () => unmount())
    w.close()
    return saved
  } }
}

const first = await simulator()
await first.change('Transition time', 10)
await first.change('Compliance', 45)
await first.advance(31)
const mid = first.patient().compliance
assert.ok(mid > 45 && mid < 65)
const standaloneRamp = await first.close()
const invited = await simulator(standaloneRamp, undefined, '?session=ABC123')
assert.equal(invited.initial().compliance, 45, 'no standalone ramp on a session link')
await invited.close()
const second = await simulator(standaloneRamp)
assert.equal(second.target(), 45)
// The last tick integrated the previous 100 ms; the checkpoint is at its end.
assert.ok(Math.abs(second.initial().compliance - (mid - 0.2)) < 0.01)
await second.advance(1)
assert.ok(second.patient().compliance < mid && second.patient().compliance > mid - 1)
await second.advance(72)
assert.equal(second.patient().compliance, 45)
const complete = await second.close()
assert.equal(complete.tab['loppjusim.manual-transition:mv:standalone'], undefined)
console.log('MV standalone: recovery resumed intermediate compliance at the original rate and cleared the completed transition.')

// An elapsed segment longer than the private window must survive two reloads.
const long = await simulator(complete)
await long.change('Transition time', 30)
await long.change('Compliance', 65)
await long.change('SPEED', 4)
await long.advance(40)
const longMid = long.patient().compliance
assert.ok(longMid > 45 && longMid < 65)
await long.click('.top-simulation-pause')
const paused = await simulator(await long.close())
assert.ok(paused.paused())
assert.equal(paused.speed(), 4)
assert.ok(Math.abs(paused.initial().compliance - (longMid + 20 * 0.4 / 30)) < 0.01)
await paused.advance(5)
const repeated = await simulator(await paused.close())
assert.ok(repeated.paused())
assert.equal(repeated.target(), 65)
assert.ok(Math.abs(repeated.initial().compliance - paused.initial().compliance) < 0.01)
await repeated.click('.top-simulation-pause')
await repeated.advance(1)
assert.ok(repeated.patient().compliance > longMid && repeated.patient().compliance < 65)
await repeated.close()

// The second step changes both the patient and device, at different rates.
assert.equal(complete.local['edusim.mv.alarm-limits'], undefined)
const alarmKey = 'loppjusim.alarm-session:mv'
const alarmCheckpoint = JSON.parse(complete.tab[alarmKey])
alarmCheckpoint.pin.revision = 8
alarmCheckpoint.pin.limits.pressureLimit = 47
alarmCheckpoint.limits.pressureLimit = 45
const panel = await simulator({ tab: { [alarmKey]: JSON.stringify({ ...alarmCheckpoint, savedAt: Date.now() }) } })
await panel.click('.metrics-alarm-limits')
assert.equal(panel.pressure(), '45')
await panel.change('Pressure limitation', 48)
assert.equal(panel.pressure(), '48')
await panel.click('.alarm-limit-actions button')
assert.equal(panel.pressure(), '47')
const afterReset = await panel.close()
assert.equal(JSON.parse(afterReset.tab[alarmKey]).limits.pressureLimit, 47)
assert.equal(afterReset.local['edusim.mv.alarm-limits'], undefined)
console.log('MV panel: recovered temporary pressure limit, reset to revision 8, no product-wide write.')
const base = { patient: JSON.parse(complete.local['edusim.mv.patient-settings']), ventilator: JSON.parse(complete.local['edusim.mv.ventilator-settings']),
  alarmLimits: JSON.parse(complete.tab['loppjusim.alarm-session:mv']).limits, patientTransitionSeconds: 0,
  waveformDisplay: { third: 'volume', fourth: null }, mediaIds: [] }
const scenario = { ...base, kind: 'dynamic', schemaVersion: 8, stages: [
  { name: 'Initial', snapshot: base, advanceTrigger: { type: 'time', seconds: 1 } },
  { name: 'Changes', snapshot: { ...base, patient: { ...base.patient, compliance: 25 },
    ventilator: { ...base.ventilator, peep: 15 } }, transition: { mode: 'linear', durationSeconds: 10 },
    transitionOverrides: { ventilator: { peep: { mode: 'linear', durationSeconds: 5 } } } },
] }
const supervised = await simulator({}, undefined, '?scenario=mv-case&mode=standalone', scenario)
assert.equal(supervised.scenario()?.checkpoint.visit, 1)
await supervised.advance(38)
assert.equal(supervised.scenario()?.checkpoint.visit, 2)
const intermediate = supervised.patient().compliance
assert.ok(intermediate < base.patient.compliance && intermediate > 25)
await supervised.click('.top-simulation-pause')
const reload = await simulator(await supervised.close(), undefined, '', scenario)
assert.equal(reload.scenario()?.checkpoint.visit, 2)
assert.equal(reload.paused(), true)
await reload.click(".top-simulation-pause")
await reload.advance(1)
assert.ok(Math.abs(reload.patient().compliance - intermediate) < 1.5)
assert.equal(reload.reports.length, 0)
await reload.close()
console.log('MV: supervised timer, interrupted ramp and paused refresh passed.')
const step = await simulator({}, scenario)
assert.equal(launches, 1)
assert.deepEqual(step.reports[0], { p_run_id: 'run-1', p_current_stage: 0, p_completed: false })
await step.advance(38)
assert.deepEqual(step.reports.at(-1), { p_run_id: 'run-1', p_current_stage: 1, p_completed: true })
const prior = step.patient().compliance
assert.ok(prior < base.patient.compliance && prior > 25, "Intermediate compliance: " + prior)
const saved = await step.close()
const recovered = await simulator(saved, scenario)
assert.equal(launches, 2)
assert.deepEqual(recovered.reports[0], { p_run_id: 'run-2', p_current_stage: 1, p_completed: true })
await recovered.advance(1)
assert.ok(Math.abs(recovered.patient().compliance - prior) < 1.5)
await recovered.advance(28)
assert.ok(recovered.patient().compliance > 25)
const lastStage = await recovered.close()
assert.equal(JSON.parse(lastStage.local['edusim.mv.ventilator-settings']).peep, 15)
const assignmentKey = 'loppjusim.scenario-runtime:/mv:assignment:ABCD1234'
const checkpoint = state => JSON.parse(state.tab[assignmentKey])
assert.ok(checkpoint(lastStage).simulationTime > checkpoint(saved).simulationTime)
assert.equal(checkpoint(lastStage).snapshot.stageIndex, 1)
const final = await simulator(lastStage, scenario)
assert.equal(launches, 3)
assert.deepEqual(final.reports[0], { p_run_id: 'run-3', p_current_stage: 1, p_completed: true })
await final.advance(52)
assert.equal(final.patient().compliance, 25)
await final.click('[aria-label="Exit scenario"]')
assert.equal(final.search(), '')
const exited = await final.close()
assert.equal(exited.tab[assignmentKey], undefined)
assert.equal(launches, 3)
console.log('MV assignment: authored stage recovery passed.')
// A terminal branch need not be the last stage. A disabled outgoing edge
// must not keep an otherwise completed path open.
const branched = {
  ...scenario, schemaVersion: 9,
  stages: [
    { ...scenario.stages[0], id: 'start' },
    { ...scenario.stages[1], id: 'end' },
    { ...scenario.stages[0], id: 'unvisited' },
  ],
  branches: [
    { id: 'finish', fromStageId: 'start', toStageId: 'end', trigger: { type: 'manual' }, priority: 1 },
    { id: 'disabled', fromStageId: 'end', toStageId: 'unvisited', trigger: { type: 'manual' }, priority: 1, enabled: false },
  ],
}
const branch = await simulator({}, branched)
assert.deepEqual(branch.reports[0], { p_run_id: 'run-4', p_current_stage: 0, p_completed: false })
await branch.click('.shared-scenario-trigger-row.manual')
assert.deepEqual(branch.reports.at(-1), { p_run_id: 'run-4', p_current_stage: 1, p_completed: true })
await branch.close()
assert.equal(launches, 4)
console.log('MV assignment: non-final stage with no enabled outgoing paths reports completion.')

const mediaCase = {
  ...branched,
  stages: [
    { ...branched.stages[0], stageType: 'media', media: {
      title: 'Image', mediaKind: 'image', mimeType: 'image/png', storagePath: 'https://test.invalid/image.png',
    } },
    branched.stages[1],
  ],
  branches: [{ ...branched.branches[0], trigger: { type: 'media-acknowledged' } }],
}
const viewer = await simulator({}, undefined, '?scenario=mv-case&mode=standalone', mediaCase)
assert.equal(viewer.scenario().checkpoint.visit, 1)
await viewer.loadImage()
await viewer.click('.shared-scenario-media-modal button:not([aria-label])')
assert.equal(viewer.scenario().checkpoint.stageId, 'end')
assert.equal(viewer.scenario().checkpoint.visit, 2)
const afterImage = await simulator(await viewer.close(), undefined, '', mediaCase)
assert.equal(afterImage.scenario().checkpoint.visit, 2)
await afterImage.close()
console.log('MV: media acknowledgement and recovery passed.')
