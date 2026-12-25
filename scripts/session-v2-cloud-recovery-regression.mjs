import assert from 'node:assert/strict'
import { connectCloudSession } from '../src/session-v2/cloudConnection.mjs'
import { candidateInvitationUrl, consumeCandidateInvitation } from '../src/session-v2/cloudInvitation.mjs'
import { authenticateSessionSocket } from '../worker/sessionV2Invitation.mjs'
import { encodeV2WebSocketSecret } from '../src/session-v2/websocketAuth.mjs'

const token = 'ab'.repeat(32)
const origin = 'https://sim.test'
const link = candidateInvitationUrl(origin, 'room-one', token)
const storage = new Map()
const browser = Object.assign(new EventTarget(), {
  location: { href: link },
  history: { replaceState: (_, __, href) => { browser.location.href = href } },
  sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  navigator: { onLine: true }, document: new EventTarget(),
})
const candidate = { sessionId: 'room-one', token }
assert.deepEqual(consumeCandidateInvitation(browser), candidate)
assert.ok(!browser.location.href.includes(token))
assert.deepEqual(consumeCandidateInvitation(browser), candidate, 'reload uses the current tab')
browser.location.href = browser.location.href.replace('room-one', 'room-two')
assert.equal(consumeCandidateInvitation(browser).token, '', 'no cross-room fallback')
browser.location.href = origin + '/edumon/ana?sessionV2Preview=1#local-pair=x'
assert.equal(consumeCandidateInvitation(browser), null)
const env = { SESSION_V2_INSTRUCTOR_TOKEN: 'i'.repeat(40), SESSION_V2_CANDIDATE_TOKEN: 'c'.repeat(40) }
const invite = 'v2invite.' + token
const instructor = encodeV2WebSocketSecret(env.SESSION_V2_INSTRUCTOR_TOKEN)
const proof = await authenticateSessionSocket(['loppjusim-v2', invite], env)
assert.equal(proof.role, 'candidate')
assert.notEqual(proof.digest, token)
assert.equal(await authenticateSessionSocket([instructor, invite], env), null)
assert.equal(await authenticateSessionSocket(['v2invite.bad'], env), null)
assert.equal((await authenticateSessionSocket([instructor], env)).role, 'instructor')

const sockets = [], states = [], packets = [], timers = new Map()
let counter = 0
browser.setTimeout = (fn, delay) => { timers.set(++counter, { fn, delay }); return counter }
browser.clearTimeout = id => timers.delete(id)
const advance = expected => {
  assert.equal(timers.size, 1)
  const [id, timer] = [...timers][0]
  assert.equal(timer.delay, expected)
  timers.delete(id)
  timer.fn()
}
browser.WebSocket = class {
  constructor(url, protocols) {
    assert.equal(url, 'wss://sim.test/api/session-v2/ws?sessionId=room-one')
    assert.deepEqual(protocols, ['loppjusim-v2', invite])
    this.protocol = protocols[0]
    this.sent = []
    sockets.push(this)
    this.onopen = null
  }
  send(data) { this.sent.push(JSON.parse(data)) }
  close() { this.closed = true }
  deliver(packet) { this.onmessage({ data: JSON.stringify({ protocol: 2, ...packet }) }) }
}
const start = () => connectCloudSession({
  browser, endpoint: 'wss://sim.test/api/session-v2/ws', sessionId: 'room-one',
  protocol: invite, expectedRole: 'candidate', onState: status => states.push(status),
  onPacket: packet => packets.push(packet),
})
const welcome = { type: 'welcome', role: 'candidate', snapshot: {
  session: { id: 'room-one' }, runtimes: [{ id: 'main' }],
} }
const stop = start()
assert.equal(states.at(-1), 'connecting')
sockets[0].deliver({ type: 'receipt' })
assert.equal(packets.length, 0)
sockets[0].deliver(welcome)
browser.document.visibilityState = 'visible'
browser.document.dispatchEvent(new Event('visibilitychange'))
assert.deepEqual(sockets[0].sent.map(p => p.type), ['resync'])
advance(5000)
assert.equal(states.at(-1), 'reconnecting')
advance(500)
sockets[0].deliver(welcome)
assert.equal(packets.length, 1, 'stale socket cannot replace the view')
sockets[1].deliver(welcome)
advance(12000)
sockets[1].deliver({ ...welcome, type: 'snapshot' })
browser.navigator.onLine = false
browser.dispatchEvent(new Event('offline'))
assert.equal(timers.size, 0)
browser.navigator.onLine = true
browser.dispatchEvent(new Event('online'))
assert.equal(sockets.length, 3)
sockets[2].deliver(welcome)
sockets[2].onclose({ code: 4001 })
assert.equal(states.at(-1), 'error')
browser.dispatchEvent(new Event('online'))
assert.equal(sockets.length, 3, 'replaced clients cannot fight for the seat')
stop()
const cancel = start()
sockets.at(-1).onclose({ code: 1006 })
cancel()
assert.equal(timers.size, 0)
start()
sockets.at(-1).deliver({ ...welcome, role: 'instructor' })
assert.equal(states.at(-1), 'error')
start()
sockets.at(-1).deliver({ ...welcome, snapshot: { ...welcome.snapshot, session: { id: 'wrong-room' } } })
assert.equal(states.at(-1), 'error')
console.log('Cloud invitation, tab recovery, wake, stale socket and retry regressions passed')
