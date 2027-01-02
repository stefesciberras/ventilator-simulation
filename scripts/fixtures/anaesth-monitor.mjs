import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

// Exercise the real Patient controls and the V3 client with a deterministic clock.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import {localBisScope, recoverBis} from './src/edumon/bisRecovery'
    import {effectiveAnaestheticDepth} from './src/edumon/anaestheticPhysiology'
    import {createRoot} from 'react-dom/client'
    import {act} from 'react'
    import {EdumonApp} from './src/edumon/EdumonApp'
    import {setInstructorMonitorDisplay,toggleInstructorMonitorDisplay} from './src/edumon/monitorDisplayActions'
    import {resetSimulation} from './src/core/simulationReset'
    import {currentNeuromuscularBlock} from './src/edumon/actionPhysiology'
    import {activateAction, getActionRuntimeDiagnostics, getActionRuntimeSimulationTime, setActionIntensity} from './src/edusim/actions/ActionRuntime'
    import {FALLBACK_ANA_ACTIONS} from './src/edumon/EdumonActionsPanel'
    import {createStaticEdumonScenario} from './src/edumon/scenarioTypes'
    import {DEFAULT_MONITOR_STATE} from './src/edumon/types'
    import {supabase} from './src/session/supabase'
    import {fetchStandaloneSessionLogEntries} from './src/teaching/session/sessionLog'
    const root = createRoot(document.querySelector('#root'))
    window.fixture = {
      act, localBisScope, recoverBis,
      mount: () => root.render(<EdumonApp/>), unmount: () => root.unmount(),
      entries: product => fetchStandaloneSessionLogEntries(product),
      toggleDisplay: (id, local) => local ? toggleInstructorMonitorDisplay(id)
        : activateAction(FALLBACK_ANA_ACTIONS.find(a => a.id === id)),
      showBis: () => activateAction(FALLBACK_ANA_ACTIONS.find(a => a.id === 'monitor-bis')),
      showItuBis: () => setInstructorMonitorDisplay('monitor-bis', true),
      defaultPatient: DEFAULT_MONITOR_STATE,
      depth: () => effectiveAnaestheticDepth(window.effectivePatient, getActionRuntimeSimulationTime()),
      showTemperature: () => setInstructorMonitorDisplay('monitor-temp', true),
      diagnostics: () => getActionRuntimeDiagnostics(),
      block: () => currentNeuromuscularBlock(getActionRuntimeSimulationTime()),
      intensity: (id, value) => setActionIntensity(id, value),
      reset: () => resetSimulation(location.pathname.endsWith('/icu') ? 'LoppjuSIM-ICU' : 'LoppjuSIM-Anaesth'),
      atropine: () => activateAction(FALLBACK_ANA_ACTIONS.find(action => action.id === 'atropine')),
      // Stub only the account and scenario service, not the launcher or runtime.
      scenario: (assignment, custom) => {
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
        if (!assignment && location.pathname.endsWith('/icu')) {
          for (const item of scenario.definition.stages) {
            delete item.snapshot.monitoring
            item.appliedVariableIds = item.appliedVariableIds.filter(id => id !== 'monitorTemperature')
          }
        }
        if (custom) custom(scenario)
        window.scenarioDefinition = { ...scenario.definition, supportedModes: scenario.supportedModes, revision: 'revision-1' }
        const user = { id: window.learner ?? 'test', is_anonymous: assignment, email: assignment ? undefined : 'test@example.invalid' }
        supabase.auth.getSession = async () => ({ data: { session: { user, access_token: 'test' } }, error: null })
        supabase.auth.getUser = async () => ({ data: { user }, error: null })
        supabase.auth.onAuthStateChange = () => ({ data: { subscription: { unsubscribe() {} } } })
        if (assignment) {
          supabase.rpc = async name => ({ error: null, data: name === 'start_self_directed_run' ? [{
            run_id: window.runId ?? 'run-1', assignment_id: window.assignmentId ?? 'assignment-1', title: 'Case',
            scenario: { displayDefaults: window.displayDefaults, envelopeVersion: 1, product: location.pathname.endsWith('/icu') ? 'edumon-icu' : 'edumon-ana', scenario },
          }] : null })
        } else {
          if (window.mediaFixture) supabase.storage.from = () => ({ createSignedUrl: window.mediaFixture.sign })
          const from = supabase.from.bind(supabase)
          supabase.from = table => {
            if (table === 'case_media' && window.mediaFixture) return {
              select: () => ({ in: async (_, ids) => ({ data: window.mediaFixture.rows.filter(item => ids.includes(item.id)), error: null }) }),
            }
            if (table !== 'instructor_presets') return from(table)
            const query = { select: () => query, eq: () => query, order: async () => ({
              error: null, data: [{ id: 'case-1', name: 'Case', scenario, instructor_id: user.id, updated_at: 'revision-1' }],
            }) }
            return query
          }
        }
      },
      // ITU has no built-in library. Provide a real shared definition from the
      // account service without enabling Anaesth-only drugs on that monitor.
      ituLibrary: () => {
        const from = supabase.from.bind(supabase)
        supabase.from = table => {
          if (table !== 'edusim_action_definitions') return from(table)
          const query = { select: () => query, order: () => query,
            in: async () => ({ error: null, data: FALLBACK_ANA_ACTIONS.filter(a => a.id === 'beta-blocker' || (window.icuSedation && a.id === 'propofol'))
              .map(a => ({ ...a, setting: 'itu' })) }) }
          return query
        }
      },
      catalogue: () => {
        const from = supabase.from.bind(supabase)
        supabase.from = table => {
          if (table !== 'edusim_action_definitions') return from(table)
          const query = { select: () => query, order: () => query, in: async () => {
            await window.catalogueReady
            return { data: FALLBACK_ANA_ACTIONS, error: null }
          } }
          return query
        }
      },
      auth: () => { supabase.auth.getSession = async () => ({data: {session: {access_token: 'test'}}}) },
    }
  ` },
  // Observe the actual input to the existing five-beat measurement function.
  // A new page has no previous beats, so its displayed average can differ.
  plugins: [{ name: 'observe-patient', setup(build) {
    // Inspect the mounted model, not just the saved payload or the fixed 100 scale.
    build.onLoad({ filter: /EdumonApp\.tsx$/ }, async ({ path }) => {
      const source = await (await import('node:fs/promises')).readFile(path, 'utf8')
      return { loader: 'tsx', contents: source.replace('  const liveSamples = useMemo', `
        window.patient = patientState
        window.testElapsed = elapsed
        window.testEffective = effectivePatientState
        window.resetLinked = () => connection.simulation.reset()
        window.changeDepth = depth => setPatientState(current => ({
          ...current, anaestheticPhysiology: { ...current.anaestheticPhysiology, depthOfAnaesthesia: depth },
        }))
        window.firstHR ??= effectivePatientState.heartRate
        window.firstDepth ??= effectivePatientState.anaestheticPhysiology?.depthOfAnaesthesia
        const liveSamples = useMemo`) }
    })
    build.onLoad({ filter: /EdumonBisTrend\.tsx$/ }, async ({ path }) => {
      const source = await (await import('node:fs/promises')).readFile(path, 'utf8')
      return { loader: 'tsx', contents: source.replace('  const visiblePoints =', `
        window.observeBis?.(() => ({ index: currentBisRef.current, phase: sampleAccumulatorRef.current,
          jitter: jitterTargetRef.current, sample: bis, points, time: source.time }))
        const visiblePoints =`) }
    })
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

const defaultRoom = 'a'.repeat(64)
export const labels = ['Heart rate', 'Systolic pressure', 'Diastolic pressure', 'SpO₂ ceiling', 'Peripheral perfusion', 'Temperature']
export async function monitor(role, remote, stored = {}, search = '', module = 'ana') {
  const url = 'https://test.invalid/edumon/' + module + (role ? '?simulation=' + role : search)
  const { window: w } = new JSDOM('<div id="root"></div>', { url, runScripts: 'outside-only', pretendToBeVisual: true })
  const { local = {}, ...tab } = stored
  const room = remote?.room ?? defaultRoom
  Object.assign(w.localStorage, local)
  Object.assign(w.sessionStorage, tab)
  if (role === 'instructor') w.sessionStorage.setItem('loppjusim-v3-instructor', JSON.stringify({ room, session: remote?.session ?? 'b'.repeat(64) }))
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
    const body = JSON.parse(init.body)
    const { snapshot, sequence } = body
    const action = url.split('/').pop()
    if (action === 'media' && remote?.mediaFetch) return remote.mediaFetch(body)
    if (action === 'publish' && snapshot && !remote.exchange) Object.assign(remote, { snapshot, sequence })
    const reply = { ...remote, writer: 'host', online: true, candidate: 'Candidate' }
    if (remote.exchange) {
      if (remote.disconnected) return new Response('{}', { status: 503 })
      const result = await remote.exchange(action, body, reply)
      if (result instanceof Response) return result
    }
    return new Response(JSON.stringify(reply))
  }
  if (remote?.mediaFixture) {
    w.mediaFixture = remote.mediaFixture
    w.URL.createObjectURL = remote.mediaFixture.createObjectURL
    w.URL.revokeObjectURL = remote.mediaFixture.revokeObjectURL
    w.HTMLMediaElement.prototype.pause = function () { this.stopped = true }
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
  if (remote?.exchange) {
    // A scenario can also drive the initial and wake polls, without taking
    // over unrelated timers (e.g. the trigger hold or the network timeout).
    const schedule = w.setTimeout.bind(w)
    const cancel = w.clearTimeout.bind(w)
    const polls = new Map()
    let id = -1
    w.setTimeout = (fn, delay, ...args) => {
      const manual = [700, 1500, 150].includes(delay) || (remote.manualPolls && delay === 0)
      if (!manual || fn.name !== 'poll') return schedule(fn, delay, ...args)
      polls.set(--id, fn)
      return id
    }
    w.clearTimeout = id => polls.delete(id) || cancel(id)
    w.poll = () => {
      const [id, fn] = polls.entries().next().value
      polls.delete(id)
      return fn()
    }
    w.catalogueReady = remote.catalogueReady
  }
  w.icuSedation = remote?.icuSedation
  w.runId = remote?.runId
  w.assignmentId = remote?.assignmentId
  w.displayDefaults = remote?.displayDefaults
  w.learner = remote?.learner
  if (remote?.fixedJitter) w.Math.random = () => 0.75
  w.observeBis = read => { w.readBis = read }
  w.eval(bundle.outputFiles[0].text)
  const { act, auth, mount, unmount, entries } = w.fixture
  if (module === 'icu') w.fixture.ituLibrary()
  if (role === 'instructor') auth()
  if (remote?.exchange) w.fixture.catalogue()
  const savedCase = local['loppjusim.scenario-runtime:/edumon/' + module]
  if ((role === 'instructor' && remote?.scenario) || search || (savedCase && !role && !remote?.signedOut)) w.fixture.scenario(search.startsWith('?assignment='), remote?.scenario)
  if (remote?.standaloneTest) w.fixture.catalogue()
  const shown = []
  const observer = new w.MutationObserver(() => {
    const value = w.document.querySelector('.edumon-value-bis .edumon-value-main')?.textContent
    if (value && shown.at(-1) !== Number(value)) shown.push(Number(value))
  })
  observer.observe(w.document.body, { childList: true, subtree: true, characterData: true })
  const wait = ms => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) })
  await act(async () => { mount() })
  await wait(35)
  if (remote?.exchange) await wait(10)
  if (search || savedCase) await wait(0)
  // The same layout must be mounted for every role and scenario entry point.
  const layout = w.document.querySelector('.edumon-monitor-body.monitor-rows')
  assert.ok(layout?.querySelector(':scope > .waveforms') && layout.querySelector(':scope > .metrics-panel'),
    'the monitor must use shared row tracks in ' + (role ?? (search || 'standalone')))
  const reading = () => w.document.querySelector('.edumon-value-art').textContent
  const systolic = () => Number(w.document.querySelector('.edumon-value-art .edumon-value-main').textContent.split('/')[0])
  const couple = () => act(async () => { input('Couple pressures').click() })
  const input = label => Array.from(w.document.querySelectorAll('label')).find(el => el.textContent.startsWith(label))?.querySelector('input, select')
  const setField = (field, value) => act(async () => {
    const proto = field.tagName === 'SELECT' ? w.HTMLSelectElement.prototype : w.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, String(value))
    field.dispatchEvent(new w.Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
  const change = (label, value) => setField(input(label), value)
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
    input, change, setField, wait, advance, values, pulse, temperature, reading, systolic, captions, couple,
    page: w, act, click: selector => act(async () => w.document.querySelector(selector).click()),
    savedCase: () => JSON.parse(w.localStorage.getItem('loppjusim.scenario-runtime:/edumon/' + module)),
    effective: () => w.effectivePatient,
    patient: () => w.patient, firstDepth: w.firstDepth, firstHR: w.firstHR,
    changeDepth: value => act(async () => w.changeDepth(value)),
    diagnostics: () => w.fixture.diagnostics(),
    block: () => w.fixture.block(),
    paused: () => w.document.querySelector('.top-simulation-pause').classList.contains('paused'),
    pause: () => act(async () => { w.document.querySelector('.top-simulation-pause').click() }),
    speed: () => Number(w.document.querySelector('.simulation-speed-control select').value),
    setSpeed: value => setField(w.document.querySelector('.simulation-speed-control select'), value),
    drug: async name => {
      if (!w.document.querySelector('.edumon-actions-panel')) {
        const tab = [...w.document.querySelectorAll('button')].find(el => el.textContent.trim() === 'ACTIONS')
        assert.ok(tab, 'Missing Actions tab')
        await act(async () => tab.click())
        await wait(20)
      }
      const expand = w.document.querySelector('[data-action-section="drugs"] button[aria-expanded="false"]')
      if (expand) await act(async () => expand.click())
      const button = [...w.document.querySelectorAll('.edumon-action-button')].find(el => el.querySelector('span')?.textContent === name)
      assert.ok(button && !button.disabled, 'Expected an enabled drug button: ' + name)
      await act(async () => button.click())
    },
    intensity: (id, value) => act(async () => w.fixture.intensity(id, value)),
    reset: () => act(async () => w.fixture.reset()),
    entries: () => Array.from(entries(module === 'icu' ? 'icu' : 'anaesth')),
    toggleDisplay: (name, local = module === 'icu' || name === 'capnography') =>
      act(async () => w.fixture.toggleDisplay('monitor-' + name, local)),
    displays: () => [
      Boolean(w.document.querySelector('.edumon-value-bis .edumon-value-main')),
      w.document.documentElement.dataset.edumonMonitorInvBp === 'true',
      Boolean(w.document.querySelector('.edumon-temperature-container')),
      w.document.documentElement.dataset.edumonMonitorCapnography === 'true',
    ],
    showBis: () => act(async () => module === 'icu' ? w.fixture.showItuBis() : w.fixture.showBis()),
    defaultPatient: w.fixture.defaultPatient,
    bisContract: { localBisScope: w.fixture.localBisScope, recoverBis: w.fixture.recoverBis },
    depth: w.fixture.depth, shown,
    bis: () => {
      const nodes = w.document.querySelectorAll('.edumon-value-bis .edumon-value-main')
      assert.ok(nodes.length <= 1, 'Expected one BIS owner')
      return { ...w.readBis?.(), display: nodes.length ? Number(nodes[0].textContent) : null }
    },
    poll: () => act(async () => { await w.poll() }),
    showTemperature: () => act(async () => { w.fixture.showTemperature() }),
    atropine: () => act(async () => { w.fixture.atropine() }),
    async close() {
      observer.disconnect()
      await act(async () => { w.dispatchEvent(new w.Event('pagehide')) })
      const storage = { ...w.sessionStorage, local: { ...w.localStorage } }
      await act(async () => unmount())
      w.close()
      return storage
    },
  }
}
