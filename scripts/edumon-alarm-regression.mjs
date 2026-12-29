import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { exchangeAlarmLimits } from '../worker/sessionV3AlarmLimits.mjs'
import { edumonAlarmLimits, legacyAlarmLimits } from '../src/edumon/alarmLimits.mjs'

const { defaults, definitions } = edumonAlarmLimits
const prior = { ...defaults, systolicLow: 87, diastolicHigh: 104, spo2Low: 93, etco2Low: 32, respiratoryRateHigh: 27 }
delete prior.temperatureLow
delete prior.temperatureHigh
assert.equal(edumonAlarmLimits.valid(prior), false)
assert.deepEqual(edumonAlarmLimits.restore(prior), { ...defaults, ...prior })
assert.deepEqual(edumonAlarmLimits.restore({ ...prior, temperatureLow: 35.55, temperatureHigh: 39.1 }), { ...defaults, ...prior })
const saved = { ...defaults, temperatureLow: 35.6, temperatureHigh: 38.1 }
assert.deepEqual(edumonAlarmLimits.restore(JSON.parse(JSON.stringify(saved))), saved)
for (const key of ['etco2Low', 'etco2High', 'respiratoryRateLow', 'respiratoryRateHigh']) delete prior[key]
assert.equal(edumonAlarmLimits.valid(prior), false)
assert.deepEqual(edumonAlarmLimits.restore(prior), { ...defaults, ...prior })
const old = { ...legacyAlarmLimits.defaults, heartRateLow: 45, mapHigh: 118, spo2Low: 94 }
assert.deepEqual(edumonAlarmLimits.restore(old), { ...defaults, ...old })
assert.equal(edumonAlarmLimits.valid(old), false, 'Only local preferences may omit new pairs')
assert.deepEqual(legacyAlarmLimits.restore(defaults), legacyAlarmLimits.defaults)
assert.deepEqual(edumonAlarmLimits.restore({ ...old, systolicLow: 200, diastolicHigh: 110 }),
  { ...defaults, ...old, diastolicHigh: 110 }, 'One invalid pair must not discard other preferences')

const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/alarms/alarmLimitTabs.ts'
    export * from './src/edumon/alarmSources.ts'
    export * from './src/edumon/alarmDefinitions.ts'
    export * from './src/edumon/monitorDisplayActions.ts'
    export * from './src/edumon/monitorEngine.ts'
    export * from './src/edumon/respiratoryPhysiology.ts'
    export * from './src/edumon/types.ts'
    export * from './src/session-management/candidateMonitor.ts'
    export * from './src/session-management/alarmLimitsChannel.ts'` },
  define: { 'import.meta.env': '{}' },
  bundle: true, write: false, format: 'esm', platform: 'browser', loader: { '.css': 'empty' },
})
const monitor = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
{
  const custom = { ...defaults, heartRateLow: 42, temperatureHigh: 40, respiratoryRateLow: 5 }
  const room = { candidate: {}, alarmLimits: { revision: 1, values: custom } }
  const host = monitor.createAlarmLimitsChannel(true, custom, () => {})
  const guest = monitor.createAlarmLimitsChannel(false, custom, () => {})
  host.receive(room.alarmLimits)
  guest.receive(room.alarmLimits)
  host.change({ ...defaults })
  host.receive(exchangeAlarmLimits(room, host.request(), true))
  const reply = exchangeAlarmLimits(room, guest.request(), false)
  guest.receive(reply)
  assert.equal(room.alarmLimits.revision, 2, 'one instructor reset must produce one revision')
  assert.deepEqual(reply.values, defaults, 'the candidate receives the full reset')
  assert.deepEqual(exchangeAlarmLimits(room, { revision: 0 }, false).values, defaults, 'rejoining retains the reset')
}
const { alarmLimitTabs, evaluateEdumonAlarms, measurementsFor, DEFAULT_MONITOR_STATE: patient,
  setInstructorMonitorDisplay, recordNibpMeasurementForAlarms: complete, clearNibpMeasurementForAlarms: reset,
  candidateMonitor } = monitor

const displayed = ['heart-rate', 'nibp', 'spo2']
const tabs = alarmLimitTabs(definitions, 'anaesth', displayed)
assert.deepEqual(tabs.map(({ tab, definitions }) => [tab, ...definitions.map(d => d.id)]), [
  ['Main', 'heart-rate', 'map', 'spo2'], ['CVS', 'heart-rate', 'systolic', 'diastolic', 'map'], ['Resp', 'spo2'],
])
assert.equal(tabs[0].definitions[1], tabs[1].definitions[3], 'One canonical MAP in both tabs')
assert.equal(tabs[0].definitions[2], tabs[2].definitions[0])
assert.deepEqual(alarmLimitTabs(definitions, 'anaesth', ['spo2']).map(g => g.tab), ['Main', 'Resp'])
assert.deepEqual(alarmLimitTabs(definitions, 'icu', ['nibp'])[1].definitions.map(d => d.id), ['map'])
assert.deepEqual(alarmLimitTabs(definitions, 'mv', displayed), [])
const respiratory = [...displayed, 'etco2']
assert.deepEqual(alarmLimitTabs(definitions, 'anaesth', respiratory)[2].definitions.map(d => d.id),
  ['spo2', 'etco2', 'respiratory-rate'])
assert.deepEqual(alarmLimitTabs(definitions, 'icu', ['etco2']), [])
assert.deepEqual(alarmLimitTabs(definitions, 'mv', respiratory), [])
const withTemperature = [...respiratory, 'temperature']
assert.deepEqual(alarmLimitTabs(definitions, 'anaesth', withTemperature).map(g => g.tab), ['Main', 'CVS', 'Resp', 'Temp'])
assert.deepEqual(alarmLimitTabs(definitions, 'anaesth', ['temperature'])[0].definitions.map(d => d.id), ['temperature'])
assert.deepEqual(alarmLimitTabs(definitions, 'icu', ['temperature']), [])
assert.deepEqual(alarmLimitTabs(definitions, 'mv', withTemperature), [])

let visibility = 'true'
globalThis.document = { documentElement: { getAttribute: () => visibility } }
const storage = new Map()
globalThis.sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
const enabled = value => setInstructorMonitorDisplay('monitor-inv-bp', value)
const read = value => typeof value === 'function' ? value() : value
function alarms(sys = 120, dia = 70, mean = 87, limits = defaults, state = patient) {
  const rules = evaluateEdumonAlarms(state, mean, limits, { systolicPressure: sys, diastolicPressure: dia })
  return rules.filter(rule => (rule.eligible === undefined || read(rule.eligible)) && read(rule.active))
    .map(rule => [rule.key, rule.priority])
}
const active = (...args) => alarms(...args).map(([key]) => key)

assert.deepEqual(active(85, 45, 59), [], 'Disabled ART and no cuff')
enabled(true)
assert.deepEqual(active(90, 50, 60), [])
assert.deepEqual(active(180, 100, 110), [])
assert.deepEqual(alarms(89, 49, 59), [['systolicLow', 'critical'], ['diastolicLow', 'warning'], ['mapLow', 'critical']])
assert.deepEqual(alarms(181, 101, 111), [['systolicHigh', 'warning'], ['diastolicHigh', 'warning'], ['mapHigh', 'warning']])
assert.deepEqual(active(), [], 'Return to range clears the rules')
assert.deepEqual(active(89, 70), ['systolicLow'], 'Reactivation')
for (const missing of [null, NaN, Infinity, -1, 0]) {
  assert.deepEqual(active(missing, missing, missing), [])
  complete({ systolic: missing, diastolic: missing, mean: missing })
  assert.deepEqual(active(), [])
}
reset()
assert.deepEqual(active(120, 70, 87, defaults, { ...patient, heartRate: 49, spo2: 89 }), ['heartRateLow', 'spo2Low'])
assert.deepEqual(active(120, 70, 87, { ...defaults, spo2High: 95 }, { ...patient, heartRate: 121 }), ['heartRateHigh', 'spo2High'])
assert.deepEqual(active(null, null, null, defaults, { ...patient, rhythm: 'asystole' }), ['asystole'])
assert.deepEqual(active(null, null, null, defaults, { ...patient, rhythm: 'ventricular-fibrillation' }), ['vf'])
assert.equal(evaluateEdumonAlarms(patient, 80, defaults).length, 10, 'Legacy path remains unchanged')

// The target is already low, but only the measured crossover can activate ART.
const target = { ...patient, systolicPressure: 80, diastolicPressure: 40 }
for (const sys of [120, 105, 95, 90, 89, 80, 90, 120]) {
  const m = measurementsFor({ ...target, systolicPressure: sys, diastolicPressure: 65 })
  assert.equal(active(m.systolicPressure, m.diastolicPressure, m.meanPressure, defaults, target)
    .includes('systolicLow'), m.systolicPressure < 90)
}

complete({ systolic: 85, diastolic: 45, mean: 58 })
assert.deepEqual(alarms(null, null, null), [['nibpSYSLow', 'critical'], ['nibpDIALow', 'warning'], ['nibpMapLow', 'critical']])
visibility = 'false'
assert.deepEqual(active(181, 101, 111), ['nibpSYSLow', 'nibpDIALow', 'nibpMapLow'])
visibility = 'true'
assert.deepEqual(active(181, 101, 111), ['systolicHigh', 'nibpSYSLow', 'diastolicHigh', 'nibpDIALow', 'mapHigh', 'nibpMapLow'])
enabled(false)
const widened = { ...defaults, systolicLow: 80, diastolicLow: 40, mapLow: 55 }
assert.deepEqual(active(120, 70, 87, widened), ['nibpSYSLow', 'nibpDIALow', 'nibpMapLow'])
complete({ systolic: 85, diastolic: 45, mean: 58 })
assert.deepEqual(active(120, 70, 87, widened), [])
complete({ systolic: 180, diastolic: 100, mean: 110 })
assert.deepEqual(active(), [])
complete({ systolic: 181, diastolic: 101, mean: 111 })
assert.deepEqual(alarms(), [['nibpSYSHigh', 'warning'], ['nibpDIAHigh', 'warning'], ['nibpMapHigh', 'warning']])
reset()
assert.deepEqual(active(), [])

for (const role of ['instructor', 'candidate']) {
  const cuff = (room, generation, cycle, measuredAt, limits) => {
    const local = candidateMonitor(room, generation, role)
    complete({ systolic: 85, diastolic: 45, mean: 58 }, values => local.cuffLimits(cycle, measuredAt, values))
    return active(120, 70, 87, limits)
  }
  const low = ['nibpSYSLow', 'nibpDIALow', 'nibpMapLow']
  assert.deepEqual(cuff('room-1', 1, 1, 123, defaults), low)
  reset()
  assert.deepEqual(cuff('room-1', 1, 1, 123, widened), low, 'Refresh preserves the original thresholds')
  assert.deepEqual(cuff('room-1', 1, 2, 234, widened), [])
  assert.deepEqual(cuff('room-1', 2, 2, 234, defaults), low)
  assert.deepEqual(cuff('room-2', 2, 2, 234, widened), [])
}
for (const value of storage.values()) {
  const saved = JSON.parse(value)
  assert.deepEqual(Object.keys(saved.cuff).sort(), ['cycle', 'limits', 'measuredAt'])
  assert.deepEqual(Object.keys(saved.cuff.limits).sort(),
    ['diastolicHigh', 'diastolicLow', 'mapHigh', 'mapLow', 'systolicHigh', 'systolicLow'])
}
console.log('Anaesth alarm placement, profile migration, measured thresholds, cuff completion and local recovery passed.')

// Keep a newer drag after loss of an acknowledgement. Do not send the pending
// candidate proposal on every poll, or replay a changed pair after a conflict.
for (const instructor of [false, true]) {
  const room = { candidate: {}, alarmLimits: { revision: 1, values: defaults } }
  const applied = []
  const channel = monitor.createAlarmLimitsChannel(instructor, old, values => applied.push(values))
  channel.receive(room.alarmLimits)
  const first = { ...defaults, systolicLow: 95 }
  const latest = { ...defaults, systolicLow: 98 }
  channel.change(first)
  const sent = channel.request()
  exchangeAlarmLimits(room, sent, instructor)
  channel.change(latest)
  assert.deepEqual(channel.request(), sent, 'Retry the original request, not the new drag')
  channel.receive(exchangeAlarmLimits(room, sent, instructor))
  if (!instructor) {
    exchangeAlarmLimits(room, { revision: 1 }, true)
    channel.receive(exchangeAlarmLimits(room, channel.request(), false))
  }
  assert.deepEqual(channel.request(), { revision: 2, values: latest })
  channel.receive(exchangeAlarmLimits(room, channel.request(), instructor))
  if (!instructor) {
    assert.deepEqual(channel.request(), { revision: 2 })
    exchangeAlarmLimits(room, { revision: 2 }, true)
    channel.receive(exchangeAlarmLimits(room, channel.request(), false))
  }
  assert.equal(room.alarmLimits.revision, 3)
  assert.deepEqual(room.alarmLimits.values, latest)
  assert.equal(channel.request().values, undefined)
  assert.equal(applied.length, 1, 'No feedback when the displayed values already match')
}

const candidate = monitor.createAlarmLimitsChannel(false, defaults, () => {})
candidate.receive({ revision: 1, values: defaults })
candidate.change({ ...defaults, systolicLow: 95 })
candidate.request()
candidate.change({ ...defaults, systolicLow: 98, diastolicHigh: 110 })
candidate.receive({ revision: 2, values: { ...defaults, systolicHigh: 185 } })
assert.deepEqual(candidate.request().values, { ...defaults, systolicHigh: 185, diastolicHigh: 110 })
assert.throws(() => candidate.receive({ revision: 1, values: defaults }), /Invalid shared alarm limits/)
console.log('Alarm retries, queued drags, stale reply protection and pair conflicts passed.')

// Completion can follow a published drag or share a poll with another
// deliberate gesture. Neither case should create extra limit revisions.
for (const instructor of [false, true]) {
  const room = { candidate: {}, alarmLimits: { revision: 1, values: defaults } }
  const events = []
  const channel = monitor.createAlarmLimitsChannel(instructor, defaults, () => {}, {
    cursor: () => ({ after: events.length, logId: room.alarmLimitLog?.id }), accept: rows => events.push(...rows),
  })
  channel.receive(room.alarmLimits)
  const poll = () => channel.receive(exchangeAlarmLimits(room, channel.request(), instructor))
  const commit = () => {
    poll()
    if (!instructor) {
      exchangeAlarmLimits(room, { revision: room.alarmLimits.revision }, true)
      poll()
    }
  }
  for (const heartRateLow of [48, 46, 45]) {
    channel.change({ ...defaults, heartRateLow })
    commit()
  }
  assert.equal(events.length, 0)
  const complete = (from, to) => channel.complete({ key: 'heartRateLow', from, to, simulationTime: 123 })
  complete(50, 45)
  commit()
  assert.equal(room.alarmLimits.revision, 4)
  assert.deepEqual(events.map(row => [row.from, row.to]), [[50, 45]])
  channel.change({ ...defaults, heartRateLow: 44 })
  complete(45, 44)
  channel.change({ ...defaults, heartRateLow: 43 })
  complete(44, 43)
  commit()
  assert.equal(room.alarmLimits.revision, 5)
  assert.deepEqual(events.map(row => [row.from, row.to]), [[50, 45], [45, 44], [44, 43]])
  assert.ok(events.every(row => row.actor === (instructor ? 'instructor' : 'candidate')))
  commit()
  assert.equal(events.length, 3)
}
console.log('Alarm log: multi-poll drags and separate adjustments in one poll passed for both roles.')

// Reuse the same evaluations across model steps, as the shared controller does.
const showCapnography = value => setInstructorMonitorDisplay('monitor-capnography', value)
const targetRate = { ...patient, respiratory: { ...patient.respiratory, respiratoryRate: 35, spontaneousRespiratoryRate: 35 } }
const rules = evaluateEdumonAlarms(targetRate, 87, defaults, measurementsFor(patient))
const respiratoryRules = rules.filter(rule => /^(etco2|respiratoryRate)/.test(rule.key))
const breathing = () => respiratoryRules.filter(rule => read(rule.eligible) && read(rule.active))
  .map(rule => [rule.key, rule.priority])
assert.equal(respiratoryRules.length, 4)
showCapnography(true)
assert.deepEqual(breathing(), [], 'No startup placeholders or target values')
const runtime = monitor.createEdumonRespiratoryRuntime(patient)
const output = runtime.output
assert.deepEqual(breathing(), [], 'A high target is not a high measured rate')
for (const value of [null, undefined, NaN, Infinity, -1, 0, 30, 50]) {
  output.estimatedEtCo2MmHg = value
  assert.deepEqual(breathing(), [])
}
for (const value of [40, 35, 30, 29.9, 30, 50, 50.1, 49, 29]) {
  output.estimatedEtCo2MmHg = value
  assert.deepEqual(breathing(), value < 30 ? [['etco2Low', 'critical']] : value > 50 ? [['etco2High', 'warning']] : [])
}
showCapnography(false)
assert.deepEqual(breathing(), [])
showCapnography(true)
assert.deepEqual(breathing(), [['etco2Low', 'critical']])
output.estimatedEtCo2MmHg = 40
for (const value of [null, undefined, NaN, Infinity, -1, 8, 30, 7, 0, 31, 12]) {
  output.respiratoryRate = value
  assert.deepEqual(breathing(), value === 0 || value === 7 ? [['respiratoryRateLow', 'warning']]
    : value === 31 ? [['respiratoryRateHigh', 'warning']] : [])
}
output.estimatedEtCo2MmHg = 55
output.respiratoryRate = 0
assert.deepEqual(breathing(), [['respiratoryRateLow', 'warning']], 'No end-tidal estimate during absent breathing')
output.respiratoryRate = 12
output.alveolarVentilationLMin = 0
assert.deepEqual(breathing(), [])
const model = monitor.createEdumonRespiratoryRuntime(patient)
const slow = { ...patient, respiratory: { ...patient.respiratory, respiratoryRate: 5, spontaneousRespiratoryRate: 5 } }
let step = model
let crossed = false
for (let time = 1; time <= 300; time++) {
  step = monitor.stepEdumonRespiratoryRuntime(step, slow, time)
  const high = step.output.estimatedEtCo2MmHg > 50
  assert.deepEqual(breathing(), high ? [['etco2High', 'warning'], ['respiratoryRateLow', 'warning']]
    : [['respiratoryRateLow', 'warning']])
  crossed ||= high
}
assert.ok(crossed, 'A real model transition must cross the upper limit')
assert.deepEqual(alarms(120, 70, 87, { ...defaults, etco2High: 120, respiratoryRateLow: 4 })
  .filter(([key]) => /^(etco2|respiratoryRate)/.test(key)), [])
showCapnography(false)
assert.deepEqual(breathing(), [])
console.log('Anaesth respiratory limits: live model crossings, availability, local visibility and recovery passed.')

const showTemperature = value => setInstructorMonitorDisplay('monitor-temp', value)
const temperature = (temperatureC, limits = defaults) => alarms(120, 70, 87, limits, { ...patient, temperatureC })
  .filter(([key]) => key.startsWith('temperature'))
assert.deepEqual(temperature(34), [], 'Disabled temperature monitoring')
showTemperature(true)
for (const value of [undefined, null, NaN, Infinity, -1, 0, '34', 35.5, 37, 38]) {
  assert.deepEqual(temperature(value), [])
}
for (const value of [36, 35.6, 35.5, 35.4, 35.5, 38, 38.1, 38, 35.4]) {
  assert.deepEqual(temperature(value), value < 35.5 ? [['temperatureLow', 'warning']]
    : value > 38 ? [['temperatureHigh', 'warning']] : [])
}
assert.deepEqual(temperature(35.5, saved), [['temperatureLow', 'warning']])
assert.deepEqual(temperature(38.1, saved), [])
assert.deepEqual(temperature(undefined, { ...defaults, temperatureHigh: 36.5 }), [], 'No display fallback')
assert.deepEqual(temperature(37, { ...defaults, temperatureHigh: 36.5 }), [['temperatureHigh', 'warning']])
showTemperature(false)
assert.deepEqual(temperature(39), [])
showTemperature(true)
assert.deepEqual(temperature(39), [['temperatureHigh', 'warning']])
showTemperature(false)
console.log('Anaesth temperature limits: decimal profile recovery, visibility, model readings and crossings passed.')
