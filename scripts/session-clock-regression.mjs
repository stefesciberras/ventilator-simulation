import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { createSessionClock, clockDue, projectClock, validClock } from '../src/core/sessionClock.mjs'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'

const anchor = { revision: 1, generation: 0, speed: 2, paused: false, elapsedMs: 12000 }
const paused = { ...anchor, paused: true, elapsedMs: 32000, revision: 2 }
for (const value of [null, {}, ...[{ elapsedMs: -1 }, { elapsedMs: Infinity }, { speed: 3 },
  { revision: 0 }, { generation: -1 }, { paused: 'false' }].map(diff => ({ ...anchor, ...diff }))]) {
  assert.equal(validClock(value), false)
}
assert.equal(projectClock(anchor, 10000), 32000)
assert.equal(projectClock(paused, 30000), 32000)
assert.equal(clockDue(anchor, anchor, 29999), false)
assert.equal(clockDue(anchor, anchor, 30000), true)
assert.equal(clockDue(anchor, paused, 1), true)
assert.equal(clockDue(paused, paused, 60000), false)
assert.equal(clockDue(anchor, { ...anchor, generation: 1 }, 0), true)
assert.equal(clockDue(anchor, { ...anchor, speed: 4 }, 0), true)

let now = 0
const follower = createSessionClock(() => now)
assert.ok(follower.receive(anchor))
now = 1000
assert.equal(follower.lessonTime(), 14000)
follower.suspend()
now += 10000
assert.equal(follower.lessonTime(), 14000)
assert.equal(follower.advance('simulation', 14000, 100, false, 2, 500), 0)
assert.equal(follower.receive(anchor), false)
assert.equal(follower.receive({ ...anchor, revision: 2, elapsedMs: 34000 }), true)
assert.equal(follower.advance('simulation', 14000, 100, false, 2, 500), 700)
assert.equal(follower.advance('simulation', 36000, 100, false, 2, 500), 0)
assert.equal(follower.receive({ ...paused, revision: 3, generation: 1 }), true)
assert.equal(follower.receive({ ...anchor, revision: 4 }), false)
assert.equal(follower.advance('simulation', 32000, 100, true, 2, 500), 0)
assert.equal(follower.advance('simulation', 31900, 100, true, 2, 500), 100)

// Same lesson, different cases. Neither learner's stage time may be replaced
// with the lesson clock, nor should one learner's dropout stop the other.
const a = createSessionClock(() => now)
const b = createSessionClock(() => now)
a.receive(anchor)
b.receive(anchor)
a.suspend()
now += 1000
assert.equal(a.advance('teaching', 1234, 100, false, 2, 500), 0)
assert.equal(b.advance('teaching', 550, 100, false, 2, 500), 200)
assert.equal(b.lessonTime(), 14000)
a.receive({ ...anchor, revision: 2, elapsedMs: 14000 })
assert.equal(a.advance('teaching', 1234, 100, false, 2, 500), 200)
assert.equal(a.lessonTime(), b.lessonTime())
assert.equal(a.advance('teaching', 1234, 100, true, 2, 500), 0)
assert.equal(createSessionClock().advance('standalone', 0, 100, false, 1, 500), 100)

// Both real tick budgets converge without rewinding or skipping fixed steps.
for (const [tick, extra, quantum] of [[16, 250, 1], [100, 500, 10]]) {
  const follow = createSessionClock(() => now)
  follow.receive({ ...anchor, elapsedMs: 32000 })
  let model = 12000
  for (let i = 0; i < 150; i++) {
    now += tick
    const delta = follow.advance('simulation', model, tick, false, 2, extra)
    assert.ok(delta >= 0 && delta <= tick * 2 + extra)
    model += Math.round(delta / quantum) * quantum
  }
  assert.ok(Math.abs(model - follow.lessonTime()) <= 20)
}
console.log('Shared local timing, drift, isolated Classroom cases and bounded recovery passed.')

// Use the production instructor/follower channel, not a second fake protocol.
const { outputFiles } = await build({ entryPoints: ['src/session-management/anaesthClock.ts'],
  bundle: true, write: false, format: 'esm', platform: 'node' })
const { anaesthClockChannel } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
let elapsed = 12
const timing = { read: () => elapsed, restore: t => { elapsed = t }, follower: createSessionClock(() => now) }
const channel = anaesthClockChannel(timing, () => now)
const first = channel.publish(anchor, false)
assert.deepEqual(first, anchor)
channel.acknowledge({ clockRevision: 1 })
for (let i = 0; i < 25; i++) {
  now += 1000
  elapsed += 2
  assert.equal(channel.publish(anchor, false), undefined)
}
channel.acknowledge({ clockRequested: true, clockRevision: 1 })
const fresh = channel.publish(anchor, false)
assert.equal(fresh.elapsedMs, 62000)
assert.equal(fresh.revision, 2)
channel.acknowledge({ clockRevision: 2 })
channel.receive({ clock: first }, 80, true)
assert.equal(elapsed, 12)
assert.equal(timing.follower.lessonTime(), 12080)
channel.suspend()
assert.equal(channel.follow(false), 0)
assert.equal(channel.receive({ clock: first }, 0, false), false)
assert.equal(channel.receive({ clock: fresh }, 0, false), true)
assert.equal(elapsed, 12, 'a reconnect is not a new-page restore')
assert.equal(timing.follower.lessonTime(), 62000)
console.log('Anaesth clock channel: no per-second publication, delay compensation and reconnect passed.')

let stored
const storage = {
  get: async () => stored, put: async (_, value) => { stored = structuredClone(value) },
  delete: async () => { stored = null }, setAlarm: async () => {}, deleteAlarm: async () => {},
}
const key = () => crypto.randomUUID().replaceAll('-', '').repeat(2)
const room = new SessionV3Room({ id: key(), storage, blockConcurrencyWhile: task => task() })
const request = async (action, data, status = 200) => {
  const response = await room.fetch(new Request('https://room.test/' + action, { method: 'POST', body: JSON.stringify(data) }))
  assert.equal(response.status, status, action)
  return response.json()
}
const realNow = Date.now
Date.now = () => now
try {
  const { session, ticket } = await request('start', {})
  const claim = key()
  await request('join', { claim, ticket })
  const { writer } = await request('attach', { session })
  const host = { session, writer, sequence: 1 }
  const guest = { claim, sequence: 1, clockRevision: 0 }
  const snapshot = { patient: { heartRate: 80, rhythm: 'sinus', systolicPressure: 120, diastolicPressure: 80,
    peripheralPerfusion: 1, spo2: 99 }, speed: 2, paused: false, transition: 5 }
  await request('publish', { ...host, snapshot, clock: anchor })
  await request('follow', { ...guest, clock: paused }, 400)
  await request('publish', { ...host, clock: { ...anchor, elapsedMs: -1 } }, 400)
  await request('publish', { ...host, clock: { ...anchor, revision: 2, speed: 4 } })
  assert.equal(stored.clock.revision, 1)
  now += 1500
  assert.equal((await request('follow', guest)).clock.elapsedMs, 15000)
  assert.equal((await request('publish', host)).clockRequested, true)
  const updated = { ...anchor, elapsedMs: 15000, revision: 2 }
  await request('publish', { ...host, clock: updated })
  await request('publish', { ...host, clock: updated })
  assert.equal(stored.sequence, 1)
  assert.equal((await request('follow', { ...guest, clockRevision: 2 })).clock, undefined)
  now += 1000
  const stop = { ...paused, elapsedMs: 17000, revision: 3 }
  await request('publish', { ...host, sequence: 2, snapshot: { ...snapshot, paused: true }, clock: stop })
  now += 5000
  assert.deepEqual((await request('follow', guest)).clock, stop)
  now += 10000
  assert.equal((await request('follow', guest)).online, false)
  const resumed = await request('attach', { session })
  assert.deepEqual(resumed.clock, stop)
  await request('publish', { ...host, clock: updated }, 410)
  assert.equal(stored.sequence, 3)
  const reattached = { ...host, writer: resumed.writer, sequence: 3 }
  await request('publish', reattached)
  const waiting = await request('follow', guest)
  assert.equal(waiting.clockRecovering, true)
  assert.equal(waiting.clock, undefined)
  const restored = { ...stop, revision: 4 }
  await request('publish', { ...reattached, clock: restored })
  assert.deepEqual((await request('follow', guest)).clock, restored)
} finally { Date.now = realNow }
console.log('V3 room: instructor authority, pause, duplicate/stale updates, recovery and writer fencing passed.')

const mv = await readFile('src/session/useTeachingSession.ts', 'utf8')
assert.doesNotMatch(mv, /command\.type === 'simulation\.pause\.set'/)
const app = await readFile('src/App.tsx', 'utf8')
assert.match(app, /sessionClock\.advance/)
assert.match(app, /scenarioElapsedSeconds=\{scenarioElapsedTime\}/)
assert.match(app, /managedClock/)
const ana = await readFile('src/edumon/EdumonApp.tsx', 'utf8')
assert.match(ana, /follower\.advance\(clockMode/)
assert.match(ana, /managedClock=\{productId === 'anaesth'\}/)

// Mount the actual shared React integration with a deterministic session row.
// No network or database changes. Only the repository write is substituted.
const { JSDOM } = await import('jsdom')
const fixture = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { useTeachingClock } from './src/teaching/session/useTeachingClock'
    import { act, useState } from 'react'
    import { createRoot } from 'react-dom/client'
    const root = createRoot(document.querySelector('main'))
    function Clock({ session, role, mode, connected, live, members }) {
      const [paused, pause] = useState(false)
      const [speed, setSpeed] = useState(1)
      const [elapsedMs, restore] = useState(12000)
      const clock = useTeachingClock({ session, role, mode, elapsedMs, paused, speed, connected,
        live, members, originMs: 0, controls: { pause, speed: setSpeed, restore } })
      window.result = { paused, speed, elapsedMs, clock }
      return null
    }
    window.show = props => act(() => root.render(<Clock {...props}/>))
    window.closeFixture = () => act(() => root.unmount())
  ` },
  format: 'iife', bundle: true, platform: 'browser', write: false, jsx: 'automatic',
  plugins: [{ name: 'test-repository', setup(plugin) {
    plugin.onResolve({ filter: /session\/supabase$/ }, () => ({ path: 'stub', namespace: 'stub' }))
    plugin.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
      contents: 'export async function updateTeachingSession(id, fields) { window.writes.push({id, fields}) }',
    }))
  } }],
})
const { window } = new JSDOM('<main/>', { runScripts: 'outside-only' })
window.IS_REACT_ACT_ENVIRONMENT = true
window.MessageChannel = class {
  port1 = {}
  port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(), 0) }
}
window.writes = []
window.eval(fixture.outputFiles[0].text)
const initial = { ...paused, revision: 15, originMs: 0, mode: 'simulation' }
let props = { role: 'instructor', connected: true, mode: 'simulation', members: 1,
  session: { id: 'one', session_clock: initial } }
await window.show(props)
assert.equal(window.result.elapsedMs, 32000)
assert.equal(window.result.paused, true)
assert.equal(window.result.speed, 2)
assert.equal(window.writes.length, 1)
assert.equal(window.writes[0].fields.session_clock.revision, 16)
assert.equal(window.writes[0].fields.session_clock.elapsedMs, 32000)
props = { ...props, role: 'candidate' }
await window.show(props)
assert.equal(window.result.paused, true)
assert.equal(window.result.clock.follower.lessonTime(), 32000)
assert.equal(window.writes.length, 1)
await window.show({ ...props, connected: false })
assert.equal(window.result.paused, true)
const live = { ...initial, paused: false, revision: 1, elapsedMs: 34000 }
await window.show({ ...props, live })
assert.equal(window.result.paused, false)
assert.ok(window.result.clock.follower.lessonTime() >= 34000)
await window.show({ ...props, session: { id: 'one', session_clock: { ...initial, revision: 14 } } })
assert.equal(window.result.paused, false)
await window.show({ ...props, session: { id: 'two', session_clock: { ...initial, revision: 1, mode: 'teaching' } }, mode: 'teaching' })
assert.equal(window.result.paused, true)
assert.equal(window.result.clock.follower.lessonTime(), 32000)
assert.equal(window.writes.length, 1)
await window.closeFixture()
window.close()
console.log('Mounted teaching clock: instructor refresh, candidate isolation, live/cloud ordering and room replacement passed.')
