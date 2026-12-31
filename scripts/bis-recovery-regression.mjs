import assert from 'node:assert/strict'
import { monitor } from './fixtures/anaesth-monitor.mjs'
import { advanceBisIndex } from '../src/edumon/sharedAnaestheticMeasurements.mjs'
import { exchange, validExchange } from '../worker/sessionV3Interventions.mjs'

const settings = { fixedJitter: true, icuSedation: true }
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
const comparable = object => JSON.parse(JSON.stringify(object, (_, value) =>
  typeof value === 'number' ? Math.round(value * 1e8) / 1e8 : value))
const display = m => {
  const reading = m.bis()
  assert.equal(reading.display, reading.sample)
  assert.equal(reading.points.at(-1).value, reading.display)
  return reading
}
const same = (m, before) => {
  const after = display(m)
  near(after.index, before.index)
  near(after.phase, before.phase)
  assert.equal(after.jitter, before.jitter)
  assert.equal(after.display, before.display)
  assert.equal(after.points.length, 1)
  assert.deepEqual(m.shown, [before.display], 'A provisional reading must not reach the portal')
}
const local = (module, stored, search = '', options = settings) => monitor(undefined, options, stored, search, module)
async function refresh(m, module, search = '', options = settings) {
  const before = display(m)
  const drugs = m.diagnostics()
  const speed = m.speed()
  const paused = m.paused()
  const stored = await m.close()
  const next = await local(module, stored, search, options)
  // The restored display must show the saved number without another activation.
  assert.equal(next.bis().display, before.display)
  same(next, before)
  near(next.bis().time, before.time)
  assert.equal(next.paused(), paused)
  assert.equal(next.speed(), speed)
  near(next.diagnostics().simulationTime, drugs.simulationTime)
  assert.deepEqual(comparable(next.diagnostics().activeEffects),
    comparable(drugs.activeEffects))
  assert.deepEqual(comparable(next.diagnostics().history), comparable(drugs.history.filter(e => e.actionKind === 'drug')))
  return next
}

for (const module of ['ana', 'icu']) {
  let m = await local(module)
  await m.showBis()
  await m.drug('Propofol')
  await m.setSpeed(4)
  await m.advance(39)
  const induction = display(m)
  assert.ok(induction.index < 100 && induction.index > 50 && induction.phase > 0)
  m = await refresh(m, module)
  m = await refresh(m, module)
  await m.advance(1)
  const next = display(m)
  near(next.index, advanceBisIndex(induction.index, m.depth(), 0.4))
  assert.equal(next.phase, 0)
  assert.equal(next.display, Math.round(next.index + 3.5))
  assert.equal(next.points.length, 2)
  await m.advance(150)
  assert.ok(display(m).index < 36)
  m = await refresh(m, module)
  await m.pause()
  m = await refresh(m, module)
  const hold = display(m)
  await m.advance(15)
  same(m, hold)
  near(m.bis().time, hold.time)
  await m.pause()
  await m.advance(1)
  near(m.bis().index, advanceBisIndex(hold.index, m.depth(), 0.4))
  assert.ok(m.bis().time > hold.time)
  await m.reset()
  assert.equal(m.bis().index, 100)
  assert.equal(m.bis().sample, 100)
  assert.equal(m.bis().points.length, 1)
  const reset = await m.close()
  assert.ok(!Object.keys(reset).some(k => k.startsWith('loppjusim.local-bis:')))
  m = await local(module, reset)
  await m.showBis()
  assert.equal(display(m).display, 100)
  assert.equal(m.bis().index, 100)
  await m.close()
  console.log(module, 'induction, sample phase, repeated refresh, suppression, pause, 4× resume, reset passed')
}
let m = await local('ana')
await m.showBis()
await m.drug('Propofol')
await m.setSpeed(4)
await m.advance(675)
const emergence = display(m)
assert.equal(m.depth(), 3)
assert.ok(emergence.index > 35 && emergence.index < 50)
m = await refresh(m, 'ana')
await m.advance(2)
assert.ok(display(m).index > emergence.index)
await m.advance(380)
assert.equal(m.depth(), 5)
assert.equal(display(m).index, 100)
assert.equal(m.bis().display, 100)
m = await refresh(m, 'ana')
await m.close()
console.log('Emergence and genuine awakening passed')

for (const module of ['ana', 'icu']) {
  for (const search of ['?scenario=case-1&mode=standalone', '?assignment=ABCD1234']) {
    const assignment = search.startsWith('?assignment')
    m = await local(module, {}, search)
    await m.showBis()
    await m.drug('Propofol')
    await m.setSpeed(4)
    await m.advance(39)
    const stored = await m.close()
    const before = JSON.parse(stored[Object.keys(stored).find(k => k.startsWith('loppjusim.local-bis:'))])
    const reload = assignment ? search : ''
    m = await local(module, stored, reload, { ...settings, runId: 'new-run' })
    same(m, { ...before, display: before.displayed })
    await m.close()
    if (assignment) {
      m = await local(module, stored, search, { ...settings, learner: 'other' })
      assert.equal(m.bis().display, null)
      await m.showBis()
      assert.notEqual(display(m).index, before.index)
      await m.close()
      m = await local(module, stored, '?assignment=WXYZ1234')
      assert.equal(m.bis().display, null)
      await m.showBis()
      assert.notEqual(display(m).index, before.index)
      await m.close()
    }
    m = await local(module === 'ana' ? 'icu' : 'ana', stored)
    assert.equal(m.bis().display, null)
    await m.showBis()
    assert.equal(display(m).index, 100)
    await m.close()
    m = await local(module, { ...stored, local: {} })
    assert.equal(m.bis().display, null)
    await m.showBis()
    assert.equal(display(m).index, 100)
    await m.close()
  }
  console.log(module, 'Classroom rehearsal, Remote, learner, assignment, product and scenario isolation passed')
}

// Keep the real V3 client, clock, activation adapter, exchange validator,
// checkpoint and reset paths. Only the transport and polling scheduler are local.
function makeRoom(patient, id = 'a') {
  const worker = { controller: {}, candidate: {}, sequence: 1 }
  const snapshots = []
  const room = {
    ...settings, worker, snapshots, room: id.repeat(64), sequence: 1,
    snapshot: { patient, transition: 0, paused: false, speed: 4 },
    clock: { revision: 1, generation: 0, elapsedMs: 10000, paused: false, speed: 4 },
    exchange(action, body, reply) {
      const host = action === 'publish'
      if (host && body.snapshot) {
        this.snapshot = body.snapshot
        this.sequence = worker.sequence = body.sequence
      }
      if (body.clock) this.clock = body.clock
      if (body.interventions) {
        assert.ok(validExchange(body.interventions, host))
        if (body.interventions.checkpoint) snapshots.push(body.interventions.checkpoint)
        reply.interventions = exchange(worker, body.interventions, host ? 'instructor' : 'candidate')
      }
      Object.assign(reply, { snapshot: this.snapshot, sequence: this.sequence,
        clock: this.clock, clockRevision: this.clock.revision, clockGeneration: this.clock.generation })
    },
  }
  return room
}
const patientMonitor = await local('ana')
const patient = patientMonitor.defaultPatient
const { localBisScope, recoverBis } = patientMonitor.bisContract
// Classroom roles keep independent state. An assignment never uses the
// invitation as the learner identity, even with an identical stage.
const scopes = new Set()
for (const product of ['anaesth', 'icu']) {
  for (const role of ['instructor', 'candidate']) {
    for (const session of ['room-1', 'room-2']) {
      for (const learner of ['A', 'B']) {
        for (const stage of ['case-1:0', 'case-1:1', 'case-2:0']) {
          const key = localBisScope([product, session, role].join(':'), stage, undefined, undefined, learner)
          assert.ok(key && !scopes.has(key))
          scopes.add(key)
        }
      }
    }
  }
  assert.equal(localBisScope(product, 'case:0', 'link', 'assignment'), null)
  assert.equal(localBisScope(product, null, 'link', 'assignment', 'A'), null)
  const saved = { time: 31, index: 42.5, displayed: 46, phase: 0.4, jitter: 3.5 }
  const earlier = { ...saved, time: 30, index: 78, displayed: 81 }
  assert.deepEqual(recoverBis(30, 2, saved, earlier), saved)
  assert.deepEqual(recoverBis(31, 2, earlier, saved), saved)
  assert.deepEqual(recoverBis(31, 2, saved, { ...earlier, time: 31 }), saved)
  assert.deepEqual(recoverBis(31, 2, { ...saved, phase: -0.5 }, earlier), earlier)
}
console.log('Shared learner scope and checkpoint ordering contract passed')
await patientMonitor.close()
const room = makeRoom(patient)
const link = async (role, storage = {}) => {
  const page = await monitor(role, room, storage)
  if (!room.catalogueReady && page.bis().index === undefined) await page.poll()
  return page
}
let host = await link('instructor')
await host.showBis()
for (const id of ['inv-bp', 'temp', 'capnography']) await host.toggleDisplay(id)
assert.deepEqual(host.displays(), [true, true, true, true])
await host.drug('Propofol')
await host.poll()
await host.poll()
await host.advance(39)
await host.poll()
const hostReading = display(host)
assert.ok(hostReading.index < 100 && hostReading.index > 50)
assert.equal(host.diagnostics().activeEffects.length, 3)
const checkpoint = room.worker.interventions.checkpoint
assert.equal(checkpoint.bisIndex, hostReading.index)
assert.equal(checkpoint.bisSample.displayed, hostReading.display)
near(checkpoint.bisSample.time, hostReading.time)
assert.equal(room.worker.interventions.head, 1)
const writes = room.snapshots.length
await host.poll()
assert.equal(room.snapshots.length, writes)
room.clock = { ...room.clock, revision: room.clock.revision + 1, elapsedMs: hostReading.time * 1000 }
let guest = await link('candidate')
assert.equal(guest.bis().display, null)
await guest.showBis()
await guest.toggleDisplay('inv-bp')
await guest.toggleDisplay('capnography')
assert.deepEqual(guest.displays(), [true, true, false, true])
same(guest, hostReading)
await guest.advance(1)
assert.ok(display(guest).index < hostReading.index)
assert.equal(guest.diagnostics().activeEffects.length, 3)
const guestReading = display(guest)
const guestStorage = await guest.close()
const hostStorage = await host.close()

for (const [role, tab, before] of [['candidate', guestStorage, guestReading], ['instructor', hostStorage, hostReading]]) {
  // Exercise late catalogue negotiation and a same-tab refresh.
  let release
  room.catalogueReady = new Promise(resolve => { release = resolve })
  const monitor = await link(role, tab)
  assert.equal(monitor.bis().display, null)
  await monitor.advance(2)
  assert.deepEqual(monitor.shown, [])
  release()
  await monitor.wait(20)
  await monitor.poll()
  if (monitor.bis().index === undefined) await monitor.poll()
  same(monitor, before)
  assert.deepEqual(monitor.displays(), [true, true, role === 'instructor', true])
  assert.equal(monitor.diagnostics().activeEffects.length, 3)
  assert.equal(room.worker.interventions.head, 1)
  await monitor.close()
  delete room.catalogueReady
}
console.log('V3 instructor and candidate, delayed catalogue, active drug and no replay passed')

guest = await link('candidate', guestStorage)
const held = display(guest)
room.disconnected = true
await guest.poll()
await guest.advance(10)
same(guest, held)
room.disconnected = false
room.clock = { ...room.clock, revision: room.clock.revision + 1, elapsedMs: held.time * 1000 }
await guest.poll()
same(guest, held)
await guest.advance(2)
assert.ok(display(guest).index < held.index)
await guest.close()
console.log('Disconnect and reconnect passed')

const other = makeRoom(patient, 'd')
const anotherHost = await monitor('instructor', other, hostStorage)
await anotherHost.poll()
assert.equal(anotherHost.bis().display, null)
await anotherHost.showBis()
assert.equal(display(anotherHost).index, 100)
await anotherHost.close()
const fresh = await link('candidate', hostStorage)
assert.deepEqual(fresh.displays(), [false, false, false, false])
await fresh.showBis()
assert.equal(display(fresh).index, room.worker.interventions.checkpoint.bisIndex)
await fresh.close()

// Newer room state beats a stale tab. A newer local sample does not get
// overwritten by an older checkpoint from a delayed instructor poll.
const key = 'loppjusim-v3-candidate-monitor'
const old = JSON.parse(guestStorage[key])
const stale = { ...old, bis: { ...old.bis, index: 20, displayed: 23, time: 10 } }
guest = await link('candidate', { ...guestStorage, [key]: JSON.stringify(stale) })
assert.equal(display(guest).index, room.worker.interventions.checkpoint.bisIndex)
assert.equal(guest.bis().display, room.worker.interventions.checkpoint.bisSample.displayed)
await guest.close()
const log = room.worker.interventions
const hello = { v: 2, catalogue: log.catalogue, after: 0 }
const scope = exchange(room.worker, hello, 'instructor').scope
const request = { ...hello, scope, after: log.head, checkpoint: { ...log.checkpoint, position: log.head } }
for (const invalid of [{ phase: 0.75 }, { jitter: 8 }, { time: -1 }, { time: 1e10 }, { index: 101 }, { displayed: 101 }]) {
  const bad = { ...request, checkpoint: { ...request.checkpoint, bisSample: { ...log.checkpoint.bisSample, ...invalid } } }
  assert.equal(validExchange(bad, true), false)
}
assert.equal(validExchange(request, false), false)
assert.ok(validExchange(request, true))
const latest = log.checkpoint.bisSample
const delayed = { ...request, checkpoint: { ...request.checkpoint, at: request.checkpoint.at + 1,
  bisIndex: 20, bisSample: { ...latest, time: 10, index: 20, displayed: 23 } } }
assert.ok(validExchange(delayed, true))
exchange(room.worker, delayed, 'instructor')
assert.equal(log.checkpoint.at, delayed.checkpoint.at)
assert.deepEqual(log.checkpoint.bisSample, latest)
assert.equal(log.checkpoint.bisIndex, latest.index)
exchange(room.worker, { ...hello, scope, after: log.head, reset: crypto.randomUUID() }, 'instructor')
assert.equal(log.checkpoint.bisIndex, undefined)
assert.equal(log.checkpoint.bisSample, undefined)
guest = await link('candidate', guestStorage)
assert.equal(guest.bis().display, null)
await guest.showBis()
assert.equal(display(guest).index, 100)
assert.equal(guest.bis().display, 100)
await guest.close()
console.log('New room, role, freshness, validation and reset generation passed')

// A manual depth is an instructor patient input, not a local BIS observation.
// Reuse the same V3 transport and check both roles with no hypnotic present.
const depthRoom = makeRoom(patient, 'f')
const connectDepth = async (role, storage = {}) => {
  const page = await monitor(role, depthRoom, storage)
  if (page.bis().index === undefined) await page.poll()
  return page
}
host = await connectDepth('instructor')
await host.showBis()
await host.advance(3)
await host.change('Depth of anaesthesia', 3)
await host.poll()
await host.advance(15)
await host.poll()
await host.poll()
const manual = display(host)
assert.equal(depthRoom.snapshot.patient.anaestheticPhysiology.depthOfAnaesthesia, 3)
depthRoom.clock = { ...depthRoom.clock, revision: depthRoom.clock.revision + 1, elapsedMs: manual.time * 1000 }
guest = await connectDepth('candidate')
await guest.showBis()
assert.equal(guest.input('Depth of anaesthesia'), undefined)
for (const [role, page] of [['candidate', guest], ['instructor', host]]) {
  assert.equal(page.depth(), 3)
  const tab = await page.close()
  assert.ok(!Object.keys(tab).some(k => k.startsWith('loppjusim.local-depth:')))
  const restored = await connectDepth(role, tab)
  assert.equal(restored.depth(), 3)
  same(restored, manual)
  if (role === 'candidate') {
    depthRoom.disconnected = true
    await restored.poll()
    await restored.advance(10)
    same(restored, manual)
    depthRoom.disconnected = false
    await restored.poll()
    assert.equal(restored.depth(), 3)
    same(restored, manual)
  }
  await restored.close()
}
console.log('V3 manual depth, both roles, refresh and reconnect passed')
