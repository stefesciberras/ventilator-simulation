import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { captureRamp, prepareTransition, recoverRamp, validRamp } from '../src/core/transitionRecovery.mjs'
import { validVitals, validSnapshot } from '../src/session-management/anaesthSnapshot.mjs'

const from = { heartRate: 78, rhythm: 'sinus', systolicPressure: 122, diastolicPressure: 68, spo2: 98, peripheralPerfusion: 1 }
const target = { ...from, heartRate: 140, rhythm: 'sinus-tachycardia', systolicPressure: 150, diastolicPressure: 80, spo2: 88, peripheralPerfusion: 0.6 }
const baseline = { patient: target, speed: 1, paused: false, transition: 10 }
assert.ok(validSnapshot(baseline), 'legacy snapshots remain readable')
for (const duration of [5, 10, 30, 60]) {
  const ramp = captureRamp({ from, to: target, start: 8, duration })
  assert.ok(validSnapshot({ ...baseline, transition: duration, ramp }))
  const midpoint = 8 + duration / 2
  for (const speed of [0.5, 1, 1.5, 2, 4]) {
    const saved = JSON.parse(JSON.stringify({ ...baseline, speed, transition: duration, ramp }))
    assert.deepEqual(recoverRamp(saved.ramp, saved.patient, midpoint, validVitals), { ...ramp, to: target })
    assert.equal(recoverRamp(saved.ramp, saved.patient, 8 + duration, validVitals), null)
  }
}
assert.equal(recoverRamp(undefined, target, 8, validVitals), null)
for (const patch of [{ start: -1 }, { start: Infinity }, { duration: 0 }, { duration: NaN }, { from: {} },
  { from: { ...from, heartRate: null } }, { from: { ...from, respiratory: {} } }, { extra: 'settings' }]) {
  assert.equal(validRamp({ from, start: 8, duration: 10, ...patch }, validVitals), false)
}

// Use MV's real profile and adapter, not a second set of physiological formulas.
const result = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/eduvent/transitionRecovery'
    export { PATIENT_PROFILES } from './src/patientProfiles'
  ` }, platform: 'node', bundle: true, format: 'esm', write: false,
})
const { captureMv, readMv, validMvPatient, PATIENT_PROFILES } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))
const origin = 8
const mv = { from: PATIENT_PROFILES.Normal, to: PATIENT_PROFILES.ARDS, start: origin + 2, duration: 10 }
const checkpoint = JSON.parse(JSON.stringify(captureMv(mv, origin, origin + 4, 3)))
assert.deepEqual(checkpoint, { ramp: { from: mv.from, start: 2, duration: 10 }, time: 4, generation: 3 })
const clock = { mode: 'simulation', elapsedMs: 7000, generation: 3, paused: true, speed: 2 }
const restored = readMv(checkpoint, clock, 10000)
assert.equal(restored.time, 7)
const modelTime = 8
const rebased = recoverRamp(restored.ramp, mv.to, restored.time, validMvPatient, modelTime - restored.time)
assert.equal((modelTime - rebased.start) / rebased.duration, 0.5)
// Both roles receive the same accepted room checkpoint. Neither may use
// a private wall clock or the start of the rebuilt integration window.
const project = (a, b, fraction) => ({ ...b, compliance: a.compliance + (b.compliance - a.compliance) * fraction })
const prepared = prepareTransition(restored.ramp, mv.to, restored.time, validMvPatient, project, modelTime - restored.time)
assert.deepEqual(prepared.ramp, rebased)
assert.equal(prepared.effective.compliance, (mv.from.compliance + mv.to.compliance) / 2)
assert.equal(prepareTransition(restored.ramp, mv.to, 12, validMvPatient, project).effective, mv.to)
assert.equal(captureMv(mv, origin, origin + 12, 3), undefined)
assert.equal(readMv(checkpoint, { ...clock, generation: 4 }, 10000), null)
assert.equal(readMv(checkpoint, { ...clock, mode: 'teaching' }, 10000), null)
assert.equal(readMv(checkpoint, clock, 5000), null)
assert.equal(readMv({ ...checkpoint, time: NaN }, clock, 10000), null)
assert.equal(readMv(checkpoint, undefined, 10000).time, 4)
assert.equal(recoverRamp(checkpoint.ramp, mv.to, 12, validMvPatient), null)
for (const key of Object.keys(mv.from)) {
  assert.equal(validMvPatient({ ...mv.from, [key]: null }), false, key)
}
console.log('Transition recovery: legacy data, durations, expiry, malformed inputs, MV time origin, generation and mode isolation passed.')
