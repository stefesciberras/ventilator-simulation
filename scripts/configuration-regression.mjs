import assert from 'node:assert/strict'
import { build } from 'esbuild'
import catalog from '../src/alarms/alarmConfig.json' with { type: 'json' }
import { edumonAlarmLimits, legacyAlarmLimits } from '../src/edumon/alarmLimits.mjs'

const { outputFiles } = await build({
  entryPoints: ['src/configuration/index.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
})
const { configurationModules, alarmLimitsForProduct, canManageConfiguration, resolveConfiguration } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

assert.deepEqual(Object.keys(configurationModules), ['alarms', 'display'])
const alarms = configurationModules.alarms
const defaults = alarms.factory()
assert.equal(alarms.valid(defaults), true)
assert.deepEqual(defaults.mvLimits, catalog.mvLimits)
assert.deepEqual(defaults.monitorLimits, edumonAlarmLimits.defaults)
for (const [source, field] of [['mv', 'mvPriorities'], ['monitor', 'monitorPriorities']]) {
  assert.deepEqual(defaults[field], Object.fromEntries(
    Object.entries(catalog[source]).map(([key, entry]) => [key, entry.bannerPriority]),
  ))
}
assert.deepEqual(alarmLimitsForProduct(defaults, 'mv'), catalog.mvLimits)
assert.deepEqual(alarmLimitsForProduct(defaults, 'anaesth'), edumonAlarmLimits.defaults)
assert.deepEqual(alarmLimitsForProduct(defaults, 'icu'), legacyAlarmLimits.defaults)
assert.equal(Object.keys(alarmLimitsForProduct(defaults, 'icu')).length, 6)
const independent = alarms.factory()
independent.mvLimits.pressureLimit = 55
independent.monitorLimits.heartRateLow = 45
independent.monitorPriorities.heartRateLow = 9
assert.deepEqual(alarms.factory(), defaults, 'factory snapshots must not share mutable settings')

for (const n of [1, 10]) {
  const values = alarms.factory()
  values.mvPriorities.apnea = n
  values.monitorPriorities.heartRateHigh = n
  values.monitorLimits.temperatureLow = 35.6
  values.mvLimits.minuteVentilationMin = 3.5
  assert.ok(alarms.valid(values))
}
for (const n of [0, 11, 1.5, '8', NaN, Infinity, null]) {
  for (const [field, key] of [['mvPriorities', 'apnea'], ['monitorPriorities', 'heartRateLow']]) {
    const values = alarms.factory()
    values[field][key] = n
    assert.equal(alarms.valid(values), false, field + ' rejected ' + n)
  }
}
for (const change of [
  values => { delete values.mvLimits.apneaTime },
  values => { values.mvLimits.peakPressure = 41 },
  values => { values.mvLimits.pressureLimit = 61 },
  values => { values.mvLimits.co2Min = 51 },
  values => { values.mvLimits.apneaTime = 31 },
  values => { values.mvLimits.minuteVentilationMax = 11.2 },
  values => { values.mvLimits.tidalVolumeMin = 800 },
  values => { values.mvLimits.respiratoryRateMax = NaN },
  values => { values.monitorLimits.temperatureLow = 35.55 },
  values => { values.monitorLimits.mapHigh = 40 },
  values => { values.monitorLimits.spo2High = 101 },
  values => { values.monitorLimits = legacyAlarmLimits.defaults },
  values => { values.mvPriorities.oxygenFailure = 1 },
  values => { values.monitorPriorities.bisHigh = 2 },
  values => { delete values.monitorPriorities.vf },
  values => { values.monitorPriorities.unknown = 1 },
  values => { values.severity = 'warning' },
  values => { values.enabled = true },
  values => { values.__proto__ = { extra: true } },
]) {
  const values = alarms.factory()
  change(values)
  assert.equal(alarms.valid(values), false, String(change))
}

const organisation = { kind: 'organisation', organisationId: 'centre-a' }
const instructor = { kind: 'instructor', instructorId: 'user-a' }
const session = { kind: 'session', sessionId: 'room-a' }
const context = { organisationId: 'centre-a', instructorId: 'user-a', sessionId: 'room-a' }
for (const role of ['owner', 'admin', 'instructor']) {
  const actor = { instructorId: 'user-a', membership: { organisation_id: 'centre-a', user_id: 'user-a', role } }
  assert.equal(canManageConfiguration(actor, organisation), role !== 'instructor')
  assert.equal(canManageConfiguration(actor, { ...organisation, organisationId: 'centre-b' }), false)
  assert.equal(canManageConfiguration({ ...actor, instructorId: 'user-b' }, organisation), false)
  assert.equal(canManageConfiguration(actor, instructor), true)
  assert.equal(canManageConfiguration(actor, { ...instructor, instructorId: 'user-b' }), false)
}
assert.equal(canManageConfiguration(null, organisation), false)
assert.equal(canManageConfiguration(null, instructor), false)
assert.equal(canManageConfiguration({ instructorId: 'user-a' }, organisation), false)
assert.equal(canManageConfiguration({ instructorId: 'user-a' }, instructor), true)

function snapshot(scope, rank, revision) {
  const values = alarms.factory()
  values.mvPriorities.apnea = rank
  return { moduleId: alarms.id, schemaVersion: alarms.schemaVersion, revision, scope, values,
    ...(scope.kind === 'session' ? {} : { state: 'published' }) }
}
const layers = {
  organisation: snapshot(organisation, 5, 200),
  instructor: snapshot(instructor, 6, 10),
  session: snapshot(session, 7, 1),
}
const resolve = (data, ctx = context) => resolveConfiguration(alarms, ctx, data)
for (const [expected, rank] of [['session', 7], ['instructor', 6], ['organisation', 5], ['factory', 9]]) {
  const result = resolve(layers)
  assert.equal(result.snapshot.scope.kind, expected)
  assert.equal(result.snapshot.values.mvPriorities.apnea, rank)
  assert.deepEqual(result.rejected, [])
  delete layers[expected]
}
const published = snapshot(organisation, 5, 200)
const pinned = resolve({ organisation: published }).snapshot
published.values.mvPriorities.apnea = 8
assert.equal(pinned.values.mvPriorities.apnea, 5, 'publishing must not change an existing copy')
assert.equal(resolve({ organisation: published }).snapshot.values.mvPriorities.apnea, 8)
for (const change of [
  { state: 'draft' }, { revision: 0 }, { revision: 1.5 }, { schemaVersion: 2 },
  { moduleId: 'different' }, { values: {} }, { scope: { ...organisation, organisationId: 'centre-b' } },
  { scope: instructor }, { untrusted: true },
]) {
  const result = resolve({ organisation: { ...published, ...change } })
  assert.deepEqual(result.rejected, ['organisation'])
  assert.deepEqual(result.snapshot.values, defaults)
}
const other = resolve({
  organisation: published,
  instructor: snapshot({ ...instructor, instructorId: 'other' }, 1, 2),
  session: snapshot({ ...session, sessionId: 'other' }, 2, 1),
})
assert.deepEqual(other.rejected, ['instructor', 'session'])
assert.equal(other.snapshot.scope.kind, 'organisation')
assert.deepEqual(resolve({ organisation: published }, {}).rejected, ['organisation'])
assert.deepEqual(resolve({ session: { ...snapshot(session, 7, 1), state: 'draft' } }).rejected, ['session'])
assert.equal(resolve({ organisation: null, instructor: null }).snapshot.revision, 0)
console.log('Configuration: factory parity, product limits, validation, organisation access, scope isolation and revision precedence passed.')
