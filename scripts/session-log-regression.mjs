import fs from 'node:fs'
import { build } from 'esbuild'
import { edumonAlarmLimits } from '../src/edumon/alarmLimits.mjs'
import strict from 'node:assert/strict'

const read = (path) => fs.readFileSync(path, 'utf8')
const assert = (condition, message) => {
  if (!condition) {
    console.error(`Session log regression: ${message}`)
    process.exitCode = 1
  }
}

const sharedTab = read('src/teaching/SharedTeachingTab.tsx')
const panel = read('src/teaching/TeachingSessionLogPanel.tsx')
const service = read('src/teaching/session/sessionLog.ts')
const nibp = read('src/edumon/EdumonNibpControl.tsx')
const anaGas = read('src/edumon/EdumonAnaGasControl.tsx')
const actionRuntime = read('src/edusim/actions/ActionRuntime.ts')
const alarms = read('src/alarms/useSharedAlarmController.ts')
const display = read('src/components/useSimulationDisplayControls.ts')
const oxygen = read('src/teaching/useTeachingSharedOxygenFlush.ts')
const instructorControls = read('src/components/InstructorAccountControls.tsx')
const productSession = read('src/teaching/session/useProductTeachingSession.ts')
const storageMigration = read('supabase/migrations/20261025_session_log_entries.sql')
const changeMigration = read('supabase/migrations/20261025_session_log_change_triggers.sql')
const membershipMigration = read('supabase/migrations/20261025_session_log_membership_and_end_events.sql')
const guide = read('src/edumon/ACTIONS_AND_EFFECTS_GUIDE.md')
const prompt = read('src/edumon/ACTIONS_AND_EFFECTS_AI_PROMPT.md')

assert(sharedTab.includes('TeachingSessionLogPanel'), 'shared Teaching tab must render Session Log')
assert(!sharedTab.includes('TeachingScenarioLogPanel'), 'shared Teaching tab must not render old Scenario Log panel')
assert(sharedTab.includes('<TeachingSessionLogPanel productId={host.appId} sessionId={sessionId} role={role} />'), 'Session Log must sit outside instructor-account gating and receive current role')
assert(panel.includes('<h3>Session Log</h3>'), 'panel must be named Session Log')
assert(panel.includes('-session-log-${stamp}.csv'), 'CSV export must use session-log filename')
assert(panel.includes('fetchStandaloneSessionLogEntries'), 'panel must load standalone local entries')
assert(panel.includes('subscribeToStandaloneSessionLogEntries'), 'panel must update live in standalone mode')
assert(panel.includes('local only'), 'standalone UI must disclose that the log is local only')
assert(panel.includes("return 'Shared simulation'"), 'Simulation mode must identify the shared simulator rather than All candidates')
assert(panel.includes("return 'All candidates'"), 'Teaching mode must retain All candidates for instructor-wide changes')
assert(panel.includes('logicalActorRole'), 'Session Log must preserve logical candidate/instructor origin independently of authenticated account identity')
assert(panel.includes('dedupeReplicatedActions'), 'replicated Simulation action events must be deduplicated')
assert(panel.includes('changes.forEach((change, index)'), 'setting snapshots must expand into one human-readable row per changed setting')
assert(panel.includes('changed by ${actorFor(entry)}'), 'setting rows must identify who made the change')
assert(panel.includes('row.subject'), 'rendered rows must show a human-readable subject')
assert(panel.includes('row.message'), 'rendered rows must show a human-readable event sentence')
assert(panel.includes('return rows.reverse()'), 'both embedded and floating Session Log views must show newest entries first')
assert(panel.includes("event_type === 'session.log.cleared'"), 'viewer must respect clear-log markers')
assert(panel.includes('clearStandaloneSessionLog'), 'standalone clear must reset the local log')
assert(panel.includes("eventType: 'session.log.cleared'"), 'teaching-session clear must add a non-destructive clear marker')
assert(panel.includes('createPortal'), 'Session Log viewer must render as an overlay portal')
assert(panel.includes('startDrag') && panel.includes('moveDrag') && panel.includes('endDrag'), 'Session Log viewer must be draggable on wide screens')
assert(panel.includes('Open viewer'), 'Session Log must expose a viewer button')
assert(panel.includes('Clear log'), 'Session Log must expose a clear button')
assert(!panel.includes('<small>{row.entry.category}</small>'), 'category badges must not clutter the human-readable log')

assert(service.includes("from('edusim_session_log_entries')"), 'client must persist teaching-session logs to shared table')
assert(service.includes("event: 'INSERT'"), 'client must subscribe to inserted teaching-session log rows')
assert(service.includes('window.sessionStorage'), 'standalone Session Log must remain browser-local')
assert(service.includes('MAX_STANDALONE_LOG_ENTRIES = 2000'), 'standalone log must be bounded')

assert(service.includes('appendStandalone'), 'standalone events must not require Supabase')
assert(service.includes('clearStandaloneSessionLog'), 'standalone Session Log must support clear')
assert(service.includes("change.path === 'anaestheticGases.fiSevoPercent'"), 'generic setting logger must defer Sevo to explicit action logging')
assert(service.includes('AUTOMATIC_MODEL_PATHS'), 'automatic modelled physiology changes must be filtered from human Session Log')
assert(service.includes('RUNTIME_BOOKKEEPING_PREFIXES'), 'action/runtime replication metadata must be filtered from human Session Log')
assert(service.includes('_originRole: runtimeContext.role'), 'client log rows must retain their logical origin role')
assert(service.includes('markSessionLogModelState'), 'model-generated state must be explicitly markable')
assert(service.includes('consumeSessionLogModelState'), 'standalone logger must be able to consume model-generated state marks')
assert(productSession.includes('configureSessionLogRuntime'), 'generic EDUMON sessions must configure Session Log context')
assert(productSession.includes("rowRuntimeMode === 'simulation'"), 'Simulation candidates must accept canonical instructor state rather than preserving stale local fields')
assert(productSession.includes('consumeSessionLogModelState(after)'), 'standalone state watcher must skip marked model-generated states')
assert(productSession.includes("eventType: 'standalone.settings.changed'"), 'EDUMON standalone setting changes must be logged')

assert(nibp.includes("eventType: 'nibp.measured'"), 'completed NIBP measurements must be logged')
assert(nibp.includes('NIBP measured — ${target.systolic}/${target.diastolic}'), 'NIBP log must include measured systolic/diastolic result')
assert(anaGas.includes("eventType: 'tof.measured'"), 'completed TOF measurements must be logged')
assert(anaGas.includes('TOF measured — count ${reading.count}, ratio ${reading.ratio.toFixed(1)}'), 'TOF log must include count and ratio')
assert(anaGas.includes("eventType: 'anaesthesia.sevo.set'"), 'Sevo control changes must be explicitly logged')
assert(anaGas.includes('SEVO_LOG_SETTLE_MS'), 'Sevo logging must debounce slider motion into one settled action')
assert(anaGas.includes('Sevo set at ${nextPercent.toFixed(1)}%'), 'Sevo log must include selected concentration')
assert(anaGas.includes('markSessionLogModelState(nextState)'), 'automatic anaesthetic physiology updates must mark their state as model-generated')

assert(actionRuntime.includes('recordSessionLogEvent'), 'Drug/Event runtime must mirror interactions to Session Log')
assert(actionRuntime.includes("category = entry.actionKind === 'drug' ? 'drug' : 'event'"), 'Drugs and Events must retain separate Session Log categories')
assert(alarms.includes("eventType: 'alarm.activated'"), 'alarm activation must be logged')
assert(alarms.includes("eventType: 'alarm.resolved'"), 'alarm resolution must be logged')
assert(alarms.includes("eventType: 'alarm.silenced'"), 'alarm silence must be logged')
assert(alarms.includes('sessionId: sessionId ?? undefined'), 'alarm logging must fall back to standalone local logging')
assert(display.includes("'display.freeze'"), 'freeze action must be logged')
assert(display.includes('sessionId: sessionId ?? undefined'), 'display actions must log in standalone mode')
assert(instructorControls.includes("'oxygen-flush': 'Oxygen flush'"), 'oxygen flush must be logged')
assert(instructorControls.includes("nebulisation: 'Nebuliser activated'"), 'nebuliser must be logged')
assert(instructorControls.includes("'inspiratory-hold': 'Inspiratory hold'"), 'inspiratory hold must be logged')
assert(instructorControls.includes("'expiratory-hold': 'Expiratory hold'"), 'expiratory hold must be logged')
assert(instructorControls.includes("role !== 'instructor' && role !== 'standalone'"), 'EDUVENT device actions must log for instructor and standalone roles')
assert(instructorControls.includes("eventType: 'standalone.settings.changed'"), 'EDUVENT standalone patient/ventilator/alarm settings must be logged')
assert(oxygen.includes("eventType: 'oxygen_flush.stopped'"), 'shared oxygen flush stop must be logged without duplicating its start')

assert(storageMigration.includes('create table if not exists public.edusim_session_log_entries'), 'migration must create durable session log table')
assert(storageMigration.includes('enable row level security'), 'teaching Session Log must use RLS')
assert(storageMigration.includes('private.is_teaching_session_member(session_id)'), 'insert policy must require session membership')
assert(storageMigration.includes('private.is_teaching_session_instructor(session_id)'), 'instructor must be authorized to read complete log')
assert(changeMigration.includes('log_teaching_session_changes'), 'instructor settings changes must be database logged')
assert(changeMigration.includes("'instructor.ventilator.changed'"), 'instructor ventilator changes must be logged')
assert(changeMigration.includes('log_candidate_session_changes'), 'candidate state changes must be database logged')
assert(changeMigration.includes("'candidate.ventilator.changed'"), 'candidate ventilator changes must be logged')
assert(membershipMigration.includes('log_session_member_join'), 'session/candidate join events must be logged')
assert(membershipMigration.includes("new.last_scenario_action <> 'freeze-waveform'"), 'candidate freeze must not duplicate shared freeze logging')

for (const [name, text] of [['guide', guide], ['prompt', prompt]]) {
  for (const phrase of ['Session Log', 'edusim_session_log_entries', 'Drug/Event', 'standalone', 'sessionStorage', 'local only']) {
    assert(text.includes(phrase), `${name} must document ${phrase}`)
  }
}

if (!process.exitCode) console.log('Session log regression checks passed')

// Exercise the real session logger, including the persisted cursor, not a
// string match for the role assigned by the local log writer.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/teaching/session/sessionLog.ts'
    export * from './src/edumon/alarmLimitLog.ts'` },
  bundle: true, write: false, format: 'esm', platform: 'browser',
  plugins: [{ name: 'no-cloud', setup(build) {
    build.onResolve({ filter: /session\/supabase$/ }, () => ({ path: 'stub', namespace: 'stub' }))
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export const supabase = { from() { throw new Error("Unexpected cloud log") } }',
    }))
  } }],
})
const source = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
const saved = new Map()
globalThis.window = { sessionStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) } }
const log = await import(source)
const context = { productId: 'anaesth', sessionId: null, role: 'standalone' }
log.configureSessionLogRuntime(context)
const rows = () => log.fetchStandaloneSessionLogEntries('anaesth')
const observed = []
const unsubscribe = log.subscribeToStandaloneSessionLogEntries('anaesth', row => observed.push(row))
const { defaults, definitions } = edumonAlarmLimits
const before = { alarmLimits: defaults, simulationPaused: false }
const after = { alarmLimits: { ...defaults, mapLow: 55 }, simulationPaused: true }
strict.deepEqual(log.diffSessionState(log.settingsWithoutAlarmLimits(before), log.settingsWithoutAlarmLimits(after)),
  [{ path: 'simulationPaused', from: false, to: true }])
strict.equal(before.alarmLimits.mapLow, 60)
for (const pair of definitions) {
  for (const key of [pair.lowKey, pair.highKey]) {
    const from = defaults[key]
    const to = Number((from + (key === pair.lowKey ? -pair.step : pair.step)).toFixed(1))
    log.recordStandaloneLimit({ key, from, to: from, simulationTime: 40 })
    log.recordStandaloneLimit({ key, from, to, simulationTime: 42.5 })
    const row = rows().at(-1)
    strict.equal(row.actor_role, 'standalone')
    strict.equal(row.category, 'alarm')
    strict.equal(row.event_type, 'alarm.limit.changed')
    strict.equal(row.simulation_time_seconds, 42.5)
    strict.deepEqual(row.details, { parameter: pair.id, bound: key === pair.lowKey ? 'lower' : 'upper',
      from, to, unit: pair.unit, simulationTimeSeconds: 42.5 })
    strict.ok(row.label.includes(pair.label) && row.label.endsWith(pair.unit))
  }
}
strict.equal(rows().length, 16)
strict.deepEqual(observed, rows())
unsubscribe()
const link = { role: 'instructor', room: 'room-a' }
const localRun = log.alarmLogRun(link)
log.configureSessionLogRuntime({ ...context, localRun })
strict.equal(rows().length, 0)
const accepted = { id: 'one', sequence: 1, actor: 'candidate', key: 'temperatureHigh', from: 38, to: 38.1, simulationTime: 91 }
log.simulationAlarmLog(link).accept([accepted, accepted], 'session-one')
strict.equal(rows().length, 1)
strict.equal(rows()[0].actor_role, 'candidate')
strict.equal(rows()[0].label, 'Temperature upper limit 38.0 → 38.1 °C')
const fresh = await import(source + '#reload')
fresh.configureSessionLogRuntime({ ...context, localRun })
const recovery = fresh.simulationAlarmLog(link)
strict.equal(recovery.cursor().after, 1)
recovery.accept([accepted])
strict.deepEqual(fresh.fetchStandaloneSessionLogEntries('anaesth'), rows())
fresh.clearStandaloneSessionLog('anaesth')
recovery.accept([accepted])
strict.equal(fresh.fetchStandaloneSessionLogEntries('anaesth').length, 0)
let resets = 0
const detach = fresh.subscribeToStandaloneSessionLogEntries('anaesth', () => {}, () => { resets++ })
recovery.accept([accepted], 'session-two')
strict.equal(resets, 1)
detach()
strict.equal(fresh.fetchStandaloneSessionLogEntries('anaesth').length, 1)
fresh.configureSessionLogRuntime(context)
strict.equal(fresh.fetchStandaloneSessionLogEntries('anaesth').length, 16)
console.log('Alarm limit logging: all eight pairs, both bounds, actor, units, simulation time, room isolation, refresh and clear passed.')
