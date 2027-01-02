import { SessionV3Room } from '../worker/sessionV3Room.mjs'
import assert from 'node:assert/strict'
import { factoryDisplay, validDisplay, validDisplayPin, displayFor } from '../src/configuration/displayPin.mjs'
import { monitor } from './fixtures/anaesth-monitor.mjs'

const values = factoryDisplay()
assert.deepEqual(values.mv.instructor, { third: 'volume', fourth: null })
assert.deepEqual(values.anaesth.candidate, { invasiveBloodPressure: false, bis: false, temperature: false, capnography: false })
values.anaesth.instructor.bis = true
values.anaesth.instructor.invasiveBloodPressure = true
values.anaesth.candidate.capnography = true
values.icu.candidate.bis = true
values.mv.candidate.third = 'co2'
assert.ok(validDisplay(values))
assert.ok(!factoryDisplay().anaesth.instructor.bis)
for (const product of ['anaesth', 'icu', 'mv']) {
  const pin = { product, schemaVersion: 1, revision: 3, profiles: values[product] }
  assert.ok(validDisplayPin(product, pin))
  assert.ok(!validDisplayPin(product, { ...pin, revision: 0 }))
  assert.ok(!validDisplayPin(product, { ...pin, schemaVersion: 2 }))
  for (const role of ['instructor', 'candidate']) {
    assert.deepEqual(displayFor(pin, 'slave', role), displayFor(pin, role))
    assert.notEqual(displayFor(pin, role), pin.profiles[role])
  }
  assert.throws(() => displayFor(pin, 'slave'))
  assert.throws(() => displayFor(pin, 'owner'))
}

const room = 'a'.repeat(64)
let state
const service = new SessionV3Room({
  storage: {
    get: async () => structuredClone(state), put: async (_, data) => { state = structuredClone(data) },
    setAlarm: async () => {}, delete: async () => { state = undefined }, deleteAlarm: async () => {},
  },
  id: room, blockConcurrencyWhile: fn => fn(),
})
const call = async (action, input) => {
  const reply = await service.fetch(new Request('https://room.internal/' + action, {
    method: 'POST', body: JSON.stringify(input),
  }))
  const data = await reply.json()
  assert.equal(reply.status, 200, action + ': ' + JSON.stringify(data))
  return data
}
const { session, ticket } = await call('start', { displayDefaults: {
  product: 'anaesth', schemaVersion: 1, revision: 3, profiles: values.anaesth,
} })
await call('join', { ticket, claim: 'c'.repeat(64) })
const remote = { room, session, manualPolls: true, async exchange(action, body, reply) {
  const data = await call(action, body)
  for (const key of Object.keys(reply)) delete reply[key]
  Object.assign(reply, data)
} }
let host = await monitor('instructor', remote)
let candidate = await monitor('candidate', remote)
const poll = async (count = 1) => {
  for (let n = 0; n < count; n++) { await host.poll(); await candidate.poll() }
}
await poll(4)
const instructor = [true, true, false, false]
const learner = [false, false, false, true]
assert.deepEqual(host.displays(), instructor)
assert.deepEqual(candidate.displays(), learner)
await host.toggleDisplay('bis', true)
await host.toggleDisplay('inv-bp', true)
await candidate.toggleDisplay('capnography', true)
const savedHost = await host.close()
const savedCandidate = await candidate.close()
host = await monitor('instructor', remote, savedHost)
candidate = await monitor('candidate', remote, savedCandidate)
await poll(4)
assert.deepEqual(host.displays(), [false, false, false, false], 'explicitly hidden displays survive reconnect')
assert.deepEqual(candidate.displays(), [false, false, false, false])
let reset
await host.act(async () => { reset = host.page.resetLinked() })
await poll(5)
assert.ok(await reset)
assert.deepEqual(host.displays(), instructor, 'new generation uses the original revision')
assert.deepEqual(candidate.displays(), learner)
await host.close()
await candidate.close()

for (const product of ['anaesth', 'icu']) {
  const displayDefaults = { product, schemaVersion: 1, revision: 3, profiles: values[product] }
  const open = (stored, learner = 'learner-1') => monitor(undefined, { displayDefaults, learner }, stored,
    '?assignment=ABCD1234', product === 'icu' ? 'icu' : 'ana')
  let m = await open()
  const expected = product === 'icu' ? [true, false, false, false] : [false, false, true, true]
  assert.deepEqual(m.displays(), expected, 'assignment display with authored monitoring')
  await m.toggleDisplay('inv-bp', true)
  const saved = await m.close()
  m = await open(saved)
  assert.equal(m.displays()[1], true)
  await m.close()
  m = await open(saved, 'learner-2')
  assert.deepEqual(m.displays(), expected)
  await m.close()
}
console.log('Display configuration: role isolation, slave mapping, V3 generation and Remote recovery passed.')
