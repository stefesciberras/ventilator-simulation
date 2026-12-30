import assert from 'node:assert/strict'
import { labels, monitor } from './fixtures/anaesth-monitor.mjs'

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

// A correct target and a correct second tick can still hide a bad first window.
for (const module of ['ana', 'icu']) {
  const options = { fixedJitter: true, icuSedation: true }
  const open = stored => monitor(undefined, options, stored, '', module)
  for (const target of [140, 45]) {
    const rising = target === 140
    let m = await open()
    await m.showBis()
    await m.advance(3)
    if (module === 'ana') await m.change('Depth of anaesthesia', 3)
    else await m.changeDepth(3)
    if (!rising) await m.change('Heart rate', 140)
    await m.advance(40)
    await m.change('Transition time', 10)
    if (!rising) await m.setSpeed(4)
    await m.change('Heart rate', target)
    await m.advance(rising ? 50 : 12)
    if (!rising) await m.pause()
    const model = m.effective().heartRate
    const bis = m.bis()
    assert.ok(model > 78 && model < 140)
    for (let n = 0; n < 2; n++) {
      m = await open(await m.close())
      assert.equal(m.patient().heartRate, target)
      if (module === 'ana') assert.equal(m.values()[0], target)
      assert.ok(Math.abs(m.firstHR - model) < 1e-6, module + ': first model')
      assert.ok(Math.abs(m.pulse() - model) < 2, module + ': first display')
      assert.equal(m.depth(), 3)
      assert.equal(m.bis().display, bis.display)
      assert.equal(m.bis().time, bis.time)
      assert.equal(m.speed(), rising ? 1 : 4)
      assert.equal(m.paused(), !rising)
    }
    if (!rising) {
      await m.advance(3)
      assert.equal(m.effective().heartRate, model)
      await m.pause()
    }
    await m.advance(1)
    assert.ok(rising ? m.effective().heartRate > model : m.effective().heartRate < model)
    await m.advance(rising ? 65 : 25)
    assert.equal(m.effective().heartRate, target)
    await m.close()
  }
}

for (const role of ['instructor', 'candidate']) {
  const seed = await monitor()
  const patient = structuredClone(seed.defaultPatient)
  await seed.close()
  const remote = {
    fixedJitter: true, sequence: 1,
    snapshot: { patient: { ...patient, heartRate: 140,
      anaestheticPhysiology: { ...patient.anaestheticPhysiology, depthOfAnaesthesia: 3 } },
      transition: 10, paused: false, speed: 1,
      ramp: { from: { heartRate: 78, systolicPressure: 122, diastolicPressure: 68, rhythm: 'sinus',
        spo2: 98, peripheralPerfusion: 1 }, start: 8, duration: 10 } },
    clock: { revision: 1, generation: 0, speed: 1, paused: false, elapsedMs: 9500 }
  }
  let m = await monitor(role, remote)
  assert.ok(Math.abs(m.pulse() - 87.3) < 1)
  await m.advance(10)
  remote.clock = { ...remote.clock, revision: 2, elapsedMs: 10500 }
  m = await monitor(role, remote, await m.close())
  assert.equal(m.depth(), 3)
  assert.ok(Math.abs(m.effective().heartRate - 93.5) < 1e-6)
  assert.ok(Math.abs(m.pulse() - 93.5) < 1)
  await m.advance(5)
  assert.ok(m.effective().heartRate > 93.5)
  await m.close()
}
console.log('First samples: standalone Anaesth/ITU, repeated and paused 4x refresh, instructor and candidate catch-up passed.')
