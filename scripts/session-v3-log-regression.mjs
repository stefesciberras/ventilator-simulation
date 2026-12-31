import assert from 'node:assert/strict'
import { randomUUID, webcrypto } from 'node:crypto'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'
import { edumonAlarmLimits } from '../src/edumon/alarmLimits.mjs'

// Mount the real monitor (including the initially hidden teaching panel).
// Feed accepted packets to the production clients, not directly to the store.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import {createRoot} from 'react-dom/client'
    import {act} from 'react'
    import {EdumonApp} from './src/edumon/EdumonApp'
    import {EdumonActionsPanel, FALLBACK_ANA_ACTIONS} from './src/edumon/EdumonActionsPanel'
    import {pinAnaesthCatalogue, createAnaesthActions} from './src/session-management/anaesthActions'
    import {createInterventionChannel} from './src/session-management/interventionChannel'
    import {monitorLink} from './src/session-management/simulationRoom'
    import {simulationAlarmLog, recordStandaloneLimit} from './src/edumon/alarmLimitLog'
    import {logPublishedSettings} from './src/edumon/simulationSettingsLog'
    import {applyVentilatorRequest} from './src/edumon/EdumonVentilatorControl'
    import {DEFAULT_MONITOR_STATE} from './src/edumon/types'
    import {createAlarmLimitsChannel} from './src/session-management/alarmLimitsChannel'
    import {edumonAlarmLimits} from './src/edumon/alarmLimits.mjs'
    import * as log from './src/teaching/session/sessionLog'
    const root = createRoot(document.querySelector('#root'))
    window.fixture = {
      renderActions: simulation => root.render(<EdumonActionsPanel simulation={simulation}/>),
      act, log, mount: () => root.render(<EdumonApp/>), unmount: () => root.unmount(),
      limits: () => simulationAlarmLog(monitorLink()), recordStandaloneLimit,
      alarmChannel: () => createAlarmLimitsChannel(true, edumonAlarmLimits.defaults, () => {}, simulationAlarmLog(monitorLink())),
      settings: () => {
        const run = log.getLocalSessionLogRun('anaesth')
        const previous = {patient: DEFAULT_MONITOR_STATE, transition: 0, speed: 1, paused: false}
        const change = {setting: 'peep', value: 7}
        const applied = { ...previous, patient: applyVentilatorRequest(previous.patient, change) }
        const published = { ...applied, patient: { ...applied.patient, temperatureC: 37.5 } }
        logPublishedSettings('other.instructor', previous, published, {change, applied})
        logPublishedSettings(run, previous, published, {change, applied})
        logPublishedSettings(run, published, published)
        const rejected = {setting: 'fiSevo', value: 1}
        logPublishedSettings(run, published, published, {change: rejected, applied: published})
        const accepted = { ...published, patient: { ...published.patient, anaestheticGases: {fiSevoPercent: 1} } }
        logPublishedSettings(run, published, accepted, {change: rejected, applied: accepted})
      },
      async actions() {
        const pinned = await pinAnaesthCatalogue(FALLBACK_ANA_ACTIONS, 'fallback')
        const noop = () => {}
        const runtime = createAnaesthActions(pinned, noop, noop, noop)
        const channel = createInterventionChannel('instructor', {
          clinical: runtime.adapter, onReset: runtime.adapter.reset, apply: noop
        })
        return { runtime, channel }
      }
    }
  ` },
  write: false, bundle: true, jsx: 'automatic', platform: 'browser', format: 'iife',
  loader: { '.css': 'empty', '.png': 'dataurl', '.webp': 'dataurl' },
  define: { 'import.meta.env': '{}' },
})

const room = 'a'.repeat(64)
async function monitor(role, stored = {}) {
  const url = 'https://test.invalid/edumon/ana' + (role ? '?simulation=' + role : '')
  const { window: w } = new JSDOM('<div id="root"></div>', { url, runScripts: 'outside-only', pretendToBeVisual: true })
  Object.assign(w.sessionStorage, stored)
  if (role === 'instructor') w.sessionStorage.setItem('loppjusim-v3-instructor', JSON.stringify({ room, session: 'b'.repeat(64) }))
  if (role === 'candidate') w.sessionStorage.setItem('loppjusim-v3-candidate', JSON.stringify({ room, claim: 'c'.repeat(64) }))
  // Keep the simulation clock deterministic and prevent external requests.
  w.requestAnimationFrame = () => 0
  w.fetch = async () => new Response('{}', { status: 503 })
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
  const { act, log, mount, unmount } = w.fixture
  const panel = () => w.document.querySelector('.teaching-session-log')
  await act(async () => { mount() })
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)) })
  if (role !== 'candidate') await act(async () => panel().querySelector('button').click())
  return {
    ...w.fixture, panel, document: w.document,
    rows: () => Array.from(panel().querySelectorAll('.teaching-session-log-entry'), row => row.textContent),
    stored: () => log.fetchStandaloneSessionLogEntries('anaesth'),
    async close() {
      const storage = { ...w.sessionStorage }
      await act(async () => unmount())
      w.close()
      return storage
    },
  }
}

const limits = edumonAlarmLimits.definitions.map(({ lowKey, step }, i) => ({
  id: randomUUID(), sequence: i + 1, actor: i % 2 ? 'instructor' : 'candidate',
  key: lowKey, from: edumonAlarmLimits.defaults[lowKey],
  to: edumonAlarmLimits.defaults[lowKey] - step, simulationTime: 15 + i,
}))
assert.equal(limits.length, 8)
const host = await monitor('instructor')
// Exercise the real Actions UI without a network or simulator session.
const panel = await monitor('instructor')
const controls = () => panel.document.querySelector('[aria-label="Candidate display"]')
const renderActions = simulation => panel.act(async () => panel.renderActions(simulation))
await renderActions({ role: 'instructor' })
await panel.act(async () => panel.document.querySelector('[aria-label="Expand Monitoring"]').click())
assert.equal(controls().querySelectorAll('button:disabled').length, 8)
const sent = []
const candidateDisplay = { commands: {}, set: (...args) => sent.push(args) }
await renderActions({ role: 'instructor', candidateDisplay })
for (const [label, id] of [['Inv BP', 'monitor-inv-bp'], ['BIS', 'monitor-bis'], ['EtCO₂', 'monitor-capnography'], ['Temp', 'monitor-temp']]) {
  const buttons = controls().querySelectorAll('[aria-label="' + label + '"] button')
  assert.deepEqual(Array.from(buttons, button => button.textContent), ['Show', 'Hide'])
  for (const button of buttons) button.click()
  assert.deepEqual(sent.splice(0), [[id, true], [id, false]])
}
await renderActions({ role: 'candidate' })
assert.equal(controls(), null)
await renderActions(undefined)
assert.equal(controls(), null)
await panel.close()
console.log('V3 Actions: candidate display commands, connection gating and instructor-only controls passed.')
assert.equal(host.log.getLocalSessionLogRun('anaesth'), room + '.instructor')
const { runtime, channel } = await host.act(async () => host.actions())
const scope = { session: room, epoch: 1, generation: 0, device: 'host' }
const packet = { v: 2, scope, catalogue: runtime.adapter.catalogue, head: 0, entries: [] }
channel.receive(packet)
const drug = runtime.definitions.find(d => d.kind === 'drug' && d.short_press_action === 'momentary')
const event = runtime.definitions.find(d => d.kind === 'event' && d.id === 'bronchospasm')
const entries = [drug, drug, event].map((definition, i) => ({
  ...runtime.command(definition, 1, false), ...scope, id: randomUUID(), kind: 'clinical',
  actor: i === 1 ? 'instructor' : 'candidate', sequence: i + 1, base: i, at: i === 2 ? 14 : 12,
}))
const accepted = { ...packet, head: entries.length, entries }
const alarmChannel = host.alarmChannel()
const alarmReply = { revision: 1, values: { ...edumonAlarmLimits.defaults }, events: limits, logId: 'log-id' }
for (const limit of limits) alarmReply.values[limit.key] = limit.to
await host.act(async () => {
  channel.receive(accepted)
  channel.receive(accepted)
  alarmChannel.receive(alarmReply)
  alarmChannel.receive(alarmReply)
})
const rows = host.rows()
assert.equal(rows.length, 11)
assert.equal(rows.filter(row => row.includes('Drug:')).length, 2)
assert.ok(rows.some(row => row.includes('Event:') && row.includes('Candidate')))
assert.ok(rows.some(row => row.includes('Instructor') && row.includes('Drug:')))
assert.ok(rows.some(row => row.includes('Candidate') && row.includes('Drug:')))
const stored = host.stored()
assert.equal(stored.length, 11)
for (const [i, entry] of stored.entries()) {
  const input = i < 3 ? entries[i] : limits[i - 3]
  assert.equal(entry.actor_role, input.actor)
  assert.equal(entry.simulation_time_seconds, input.at ?? input.simulationTime)
  if (i < 3) assert.equal(entry.details.interventionId, input.id)
  else {
    const { unit, label } = edumonAlarmLimits.definitions[i - 3]
    assert.equal(entry.details.unit, unit)
    assert.equal(entry.details.from, input.from)
    assert.equal(entry.details.to, input.to)
    assert.ok(rows.some(row => row.includes(label) && row.includes(unit) && row.includes('Sim ')))
  }
}
const checkpoint = runtime.adapter.checkpoint(entries.length)
const refreshed = await monitor('instructor', await host.close())
const recovered = await refreshed.act(async () => refreshed.actions())
await refreshed.act(async () => {
  recovered.channel.receive({ ...accepted, checkpoint })
  refreshed.alarmChannel().receive(alarmReply)
})
assert.deepEqual(refreshed.rows(), rows)
assert.equal(refreshed.limits().cursor().after, limits.length)
const context = refreshed.log.getSessionLogRuntimeContext()
await refreshed.act(async () => refreshed.log.configureSessionLogRuntime({ ...context, localRun: 'other.instructor' }))
assert.deepEqual(refreshed.rows(), [])
await refreshed.act(async () => refreshed.log.configureSessionLogRuntime(context))
assert.deepEqual(refreshed.rows(), rows)
await refreshed.act(async () => refreshed.settings())
const settings = refreshed.rows().slice(0, 3)
assert.equal(refreshed.rows().length, 14)
assert.match(settings[0], /Sevo set at 1.0% by Candidate/)
assert.match(settings[1], /temperature .*37.5, changed by Instructor/)
assert.match(settings[2], /PEEP .*7, changed by Candidate/)
assert.ok(refreshed.stored().slice(-3).every(row => Number.isFinite(row.simulation_time_seconds)))
const storage = await refreshed.close()

const candidate = await monitor('candidate')
assert.equal(candidate.panel(), null)
assert.ok(!Array.from(candidate.document.querySelectorAll('button')).some(button => /^(Teaching|Session Log)$/i.test(button.textContent.trim())))
await candidate.close()

const standalone = await monitor(null, storage)
assert.deepEqual(standalone.rows(), [])
await standalone.act(async () => standalone.recordStandaloneLimit(limits[0]))
assert.equal(standalone.stored()[0].actor_role, 'standalone')
assert.equal(standalone.rows().length, 1)
const reopened = await monitor(null, await standalone.close())
assert.equal(reopened.rows().length, 1)
await reopened.close()
console.log('Anaesth Session Log lifecycle: V3 visibility, actors, timestamps, replay, refresh, scope isolation, candidate restrictions and standalone retention passed.')
