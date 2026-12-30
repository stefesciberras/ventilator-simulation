import assert from 'node:assert/strict'
import { monitor } from './fixtures/anaesth-monitor.mjs'

const key = 'loppjusim.local-drugs:anaesth:standalone'
const log = m => m.entries().filter(row => row.category === 'drug').map(row => [row.id, row.event_type, row.details.actionId])
const drugState = m => {
  const snapshot = m.diagnostics()
  // Scenario monitoring switches are restored independently by the stage.
  for (const key of ['activeEffects', 'activeToggleActions', 'history']) {
    snapshot[key] = snapshot[key].filter(entry => entry.actionKind === 'drug')
  }
  return snapshot
}
const weights = m => m.diagnostics().activeEffects.map(a => [a.instanceId, a.currentWeight])
// Separate signal and animation frames may differ by roundoff at 4× speed.
const comparable = value => JSON.parse(JSON.stringify(value, (_, v) => typeof v === 'number' ? Math.round(v * 1e8) / 1e8 : v))
const equal = (a, b) => assert.deepEqual(comparable(a), comparable(b))

async function refresh(m, search = '') {
  const before = drugState(m)
  const history = log(m)
  const paused = m.paused()
  const speed = m.speed()
  const stored = await m.close()
  const next = await monitor(undefined, undefined, stored, search)
  equal(drugState(next), before)
  equal(log(next), history)
  assert.equal(next.paused(), paused)
  assert.equal(next.speed(), speed)
  return next
}

let m = await monitor()
await m.drug('Propofol')
await m.advance(50)
assert.equal(log(m).length, 1)
assert.ok(weights(m)[0][1] > 0 && weights(m)[0][1] < 1)
m = await refresh(m)
await m.pause()
m = await refresh(m)
const held = m.diagnostics()
await m.advance(50)
equal(m.diagnostics(), held)
m = await refresh(m)
await m.pause()
await m.setSpeed(4)
await m.advance(60)
assert.equal(weights(m)[0][1], 1)
m = await refresh(m)
await m.advance(480)
const recovery = weights(m)[0][1]
assert.ok(recovery > 0 && recovery < 1)
m = await refresh(m)
await m.advance(10)
assert.ok(weights(m)[0][1] < recovery)
assert.equal(log(m).length, 1)
await m.drug('Propofol')
const ids = weights(m).map(([id]) => id)
assert.equal(ids.length, 6)
assert.equal(new Set(ids).size, 6)
m = await refresh(m)
assert.equal(log(m).length, 2)
assert.deepEqual(Array.from(m.diagnostics().history, e => e.sequence), [1, 2])
await m.close()
console.log('Propofol onset, pause/resume, peak, recovery, repeated refresh and distinct doses passed.')

for (const reversal of ['Sugammadex', 'Neostigmine']) {
  m = await monitor()
  await m.setSpeed(4)
  await m.drug('Relaxant')
  await m.advance(310)
  assert.equal(m.block(), 1)
  m = await refresh(m)
  assert.equal(m.block(), 1)
  await m.drug(reversal)
  await m.advance(55)
  const block = m.block()
  assert.ok(block < 1 && block > 0)
  m = await refresh(m)
  assert.equal(m.block(), block)
  await m.advance(10)
  assert.ok(m.block() < block)
  assert.equal(log(m).length, 2)
  await m.close()
}
console.log('Established blockade and both reversal paths passed.')

m = await monitor()
await m.drug('Remifentanil infusion')
await m.advance(40)
await m.intensity('remifentanil', 1.35)
m = await refresh(m)
assert.equal(m.diagnostics().activeToggleActions[0].intensity, 1.35)
await m.drug('Remifentanil infusion')
await m.advance(20)
assert.equal(m.diagnostics().activeToggleActions.length, 0)
const residual = weights(m)[0][1]
assert.ok(residual > 0)
m = await refresh(m)
await m.advance(20)
assert.ok(weights(m)[0][1] < residual)
assert.deepEqual(log(m).map(entry => entry[1]), ['action.drug.activate', 'action.drug.intensity', 'action.drug.deactivate'])
await m.drug('TIVA (Propofol TCI)')
await m.reset()
assert.equal(m.diagnostics().activeEffects.length, 0)
assert.equal(m.diagnostics().history.length, 0)
const reset = await m.close()
assert.ok(!reset[key])
m = await monitor(undefined, undefined, reset)
assert.equal(m.diagnostics().activeEffects.length, 0)
assert.equal(m.diagnostics().activeToggleActions.length, 0)
assert.equal(m.diagnostics().history.length, 0)
await m.close()
console.log('Infusion levels, stop, residual recovery and reset passed.')

for (const search of ['?scenario=case-1&mode=standalone', '?assignment=ABCD1234']) {
  m = await monitor(undefined, undefined, {}, search)
  await m.drug('Propofol')
  await m.advance(20)
  m = await refresh(m, search.startsWith('?assignment') ? search : '')
  await m.advance(12)
  assert.equal(m.diagnostics().activeEffects.length, 3)
  await m.close()
}
console.log('Classroom rehearsal and Remote assignment recovery passed.')

m = await monitor()
await m.drug('Propofol')
await m.advance(20)
const stored = await m.close()
const bad = JSON.parse(stored[key])
bad.drugs.runtime.activeEffects[0].startedAtSimulationTime = bad.time + 10
for (const value of ['not json', JSON.stringify(bad), JSON.stringify({ ...JSON.parse(stored[key]), savedAt: Date.now() - 301000 })]) {
  m = await monitor(undefined, undefined, { ...stored, [key]: value })
  assert.equal(m.diagnostics().activeEffects.length, 0)
  assert.ok(!(await m.close())[key])
}
m = await monitor(undefined, undefined, stored, '', 'icu')
assert.equal(m.diagnostics().activeEffects.length, 0)
await m.close()
console.log('Invalid, expired and cross-product checkpoints rejected.')

const room = { sequence: 0 }
for (const role of ['instructor', 'candidate']) {
  m = await monitor(role, room, stored)
  assert.equal(drugState(m).activeEffects.length, 0)
  assert.equal(drugState(m).history.length, 0)
  await m.advance(5)
  assert.equal(drugState(m).activeEffects.length, 0)
  await m.close()
}
console.log('Neither Simulation role imports a Standalone drug checkpoint.')

m = await monitor()
await m.change('Transition time', 10)
await m.change('Heart rate', 140)
await m.drug('Propofol')
await m.advance(50)
const intermediate = m.effective().heartRate
assert.ok(intermediate > 78 && intermediate < 140)
m = await refresh(m)
await m.advance(1)
assert.ok(m.effective().heartRate >= intermediate && m.effective().heartRate < 140)
assert.equal(m.values()[0], 140)
await m.advance(50)
assert.equal(m.effective().heartRate, 140)
assert.equal(log(m).length, 1)
await m.close()
console.log('Drug recovery and the manual HR transition share the recovered simulation time.')

m = await monitor(undefined, undefined, {}, '', 'icu')
await m.drug('Beta blocker')
await m.advance(20)
const icu = drugState(m)
assert.equal(icu.activeEffects.length, 3)
m = await monitor(undefined, undefined, await m.close(), '', 'icu')
equal(drugState(m), icu)
await m.close()
console.log('The shared ITU monitor recovers its own drug instances.')
