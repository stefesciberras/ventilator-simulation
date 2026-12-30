import assert from 'node:assert/strict'
import { monitor } from './fixtures/anaesth-monitor.mjs'
import { advanceBisIndex } from '../src/edumon/sharedAnaestheticMeasurements.mjs'

const options = { fixedJitter: true, icuSedation: true }
const open = (module, stored, search = '', identity = {}) => monitor(undefined, { ...options, ...identity }, stored, search, module)
const slider = 'Depth of anaesthesia'
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`)
const base = m => m.patient().anaestheticPhysiology.depthOfAnaesthesia
const read = m => {
  const b = m.bis()
  assert.equal(b.display, b.sample)
  assert.equal(b.points.at(-1).value, b.display)
  return b
}
async function reload(m, module) {
  const b = read(m)
  const physiology = structuredClone(m.patient().anaestheticPhysiology)
  const effective = m.depth()
  const speed = m.speed()
  const paused = m.paused()
  const displays = m.displays()
  const active = structuredClone(m.diagnostics().activeEffects)
  const next = await open(module, await m.close())
  assert.equal(next.firstDepth, physiology.depthOfAnaesthesia)
  assert.deepEqual(structuredClone(next.patient().anaestheticPhysiology), physiology)
  assert.equal(next.depth(), effective)
  if (module === 'ana') assert.equal(Number(next.input(slider).value), effective)
  assert.equal(next.speed(), speed)
  assert.equal(next.paused(), paused)
  assert.deepEqual(next.displays(), displays)
  const restored = next.diagnostics().activeEffects
  assert.deepEqual(Array.from(restored, a => a.instanceId), active.map(a => a.instanceId))
  restored.forEach((a, i) => near(a.currentWeight, active[i].currentWeight))
  const after = read(next)
  near(after.index, b.index)
  near(after.phase, b.phase)
  near(after.time, b.time)
  assert.equal(after.display, b.display)
  assert.deepEqual(next.shown, [b.display])
  return next
}

for (const module of ['ana', 'icu']) {
  let m = await open(module)
  await m.showBis()
  await m.advance(3)
  if (module === 'ana') {
    await m.change(slider, 3)
    await m.change('Anaesthetic sensitivity', 0.3)
    await m.change('Anaesthesia response', -0.5)
    assert.equal(m.patient().anaestheticPhysiology.responseBaseline.heartRate, 78)
  } else {
    // ITU has the shared patient model but no Anaesth slider.
    assert.equal(m.input(slider), undefined)
    await m.changeDepth(3)
  }
  await m.advance(40)
  const initial = read(m)
  assert.equal(initial.display, 85)
  assert.equal(m.depth(), 3)
  m = await reload(m, module)
  m = await reload(m, module)
  await m.advance(1)
  near(read(m).index, advanceBisIndex(initial.index, 3, 0.1))
  await m.setSpeed(4)
  await m.advance(15)
  await m.pause()
  m = await reload(m, module)
  const paused = read(m)
  await m.advance(10)
  near(read(m).time, paused.time)
  near(read(m).index, paused.index)
  await m.pause()
  await m.advance(1)
  near(read(m).time, paused.time + 0.4)
  near(read(m).index, advanceBisIndex(paused.index, 3, 0.4))
  await m.drug('Propofol')
  await m.advance(35)
  assert.equal(base(m), 3)
  assert.ok(m.depth() < 3)
  m = await reload(m, module)
  assert.equal(base(m), 3)
  await m.advance(1)
  assert.ok(m.depth() < 3)
  await m.reset()
  await m.advance(1)
  assert.equal(base(m), 5)
  assert.equal(m.depth(), 5)
  const reset = await m.close()
  assert.ok(!Object.keys(reset).some(k => k.startsWith('loppjusim.local-depth:')))
  m = await open(module, reset)
  assert.equal(m.depth(), 5)
  assert.equal(m.diagnostics().activeEffects.length, 0)
  await m.close()
  console.log(module, 'first patient, repeated reload, pause, 4x, drugs, BIS and reset passed')
}

let m = await open('ana')
await m.showBis()
await m.advance(3)
await m.change(slider, 2)
await m.advance(45)
await m.change(slider, 4)
await m.advance(10)
const rising = read(m)
m = await reload(m, 'ana')
await m.advance(10)
assert.ok(read(m).index > rising.index)
await m.change(slider, 5)
await m.advance(10)
assert.equal(m.patient().heartRate, 78)
assert.equal(m.patient().anaestheticPhysiology.responseBaseline, undefined)
assert.equal(read(m).index, 100)
assert.equal(read(m).display, 100)
await m.close()

m = await open('ana')
await m.showBis()
await m.advance(3)
await m.change(slider, 3)
await m.advance(40)
await m.change('Transition time', 10)
await m.change('Heart rate', 140)
await m.advance(21)
const hr = m.effective().heartRate
assert.ok(hr > 78 && hr < 140)
m = await reload(m, 'ana')
near(m.effective().heartRate, hr)
await m.advance(20)
assert.ok(m.effective().heartRate > hr && m.effective().heartRate < 140)
assert.equal(m.depth(), 3)
await m.advance(72)
assert.equal(m.effective().heartRate, 140)
assert.equal(m.depth(), 3)
assert.ok(!m.shown.includes(100))
await m.close()
console.log('Rising depth, genuine awakening, original baseline and in-flight HR ramp passed')

for (const module of ['ana', 'icu']) {
  for (const search of ['?scenario=case-1&mode=standalone', '?assignment=ABCD1234']) {
    const remote = search.startsWith('?assignment')
    m = await open(module, {}, search)
    await m.showBis()
    await m.advance(70)
    if (module === 'ana') await m.change(slider, 3)
    else await m.changeDepth(3)
    await m.advance(40)
    const stored = await m.close()
    const reloadUrl = remote ? search : ''
    m = await open(module, stored, reloadUrl, { runId: 'new-run' })
    assert.equal(m.depth(), 3)
    near(read(m).time, 19)
    assert.deepEqual(m.shown, [86])
    await m.advance(10)
    assert.ok(read(m).index < 80)
    await m.close()
    if (remote) {
      for (const identity of [{ learner: 'other' }, { assignmentId: 'other' }]) {
        m = await open(module, stored, search, identity)
        assert.equal(base(m), 5)
        assert.equal(m.depth(), 5)
        assert.equal(m.bis().display, null)
        await m.close()
      }
    }
    m = await open(module, { ...stored, local: {} })
    assert.equal(m.depth(), 5)
    await m.close()
  }
}
console.log('Accepted stage, Remote assignment and learner isolation passed')

m = await open('ana')
await m.advance(2)
await m.change(slider, 2)
await m.advance(2)
const local = await m.close()
const key = Object.keys(local).find(k => k.startsWith('loppjusim.local-depth:'))
const saved = JSON.parse(local[key])
for (const invalid of [
  { savedAt: Date.now() - 300001 }, { time: -1 }, { autoDepth: 6 },
  { physiology: { ...saved.physiology, depthOfAnaesthesia: 0 } },
  { physiology: { ...saved.physiology, responseBaseline: { heartRate: 42 } } },
]) {
  m = await open('ana', { ...local, [key]: JSON.stringify({ ...saved, ...invalid }) })
  assert.equal(m.firstDepth, 5)
  assert.equal(m.depth(), 5)
  await m.close()
}
m = await open('icu', local)
assert.equal(m.depth(), 5)
await m.close()
m = await open('ana', local, '?scenario=case-1&mode=standalone')
assert.equal(m.depth(), 5)
await m.close()
console.log('Expired, invalid, cross-product and new-stage depth rejected')

// No gas callback has run before the user pauses and selects a depth.
m = await open('ana')
await m.pause()
await m.change(slider, 2)
await m.showBis()
m = await reload(m, 'ana')
await m.pause()
await m.advance(10)
assert.equal(m.depth(), 2)
assert.ok(read(m).index < 100)
await m.close()
console.log('Manual selection before the first gas frame survived paused reload and resume')
