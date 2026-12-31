import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { build } from 'esbuild'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'

const hello = { v: 1, after: 0 }
const probe = (base, value = 7) => ({ kind: 'probe', id: randomUUID(), value, base })
const accept = ({ id }, at = 42) => ({ id, accept: true, at })

// Use the original signed Worker/Miniflare harness, not a stand-in gateway.
export async function testInterventions(request, host, settings) {
  const { room, ticket, session } = await host('start')
  const claim = randomUUID().replaceAll('-', '').repeat(2)
  await request('join', { room, claim, ticket }, 200)
  const { writer } = await host('attach', { session })
  const post = { room, session, writer, sequence: 1 }
  const guest = { room, claim, sequence: 1 }
  const publish = async (interventions, status = 200) =>
    (await request('publish', { ...post, interventions }, status)).interventions
  const follow = async (interventions, status = 200) =>
    (await request('follow', { ...guest, interventions }, status)).interventions
  const instructor = (await request('publish', { ...post, snapshot: settings, interventions: hello }, 200)).interventions
  const candidate = await follow(hello)
  const i = { ...hello, scope: instructor.scope }
  const c = { ...hello, scope: candidate.scope }
  assert.notEqual(i.scope.device, c.scope.device)
  assert.equal(i.scope.session, c.scope.session)
  const one = probe(1)
  const two = probe(1)
  for (const invalid of [
    { ...c, v: 2 }, { ...c, role: 'instructor' }, { ...c, decide: accept(one) }, { ...c, reset: randomUUID() },
    { ...c, submit: { ...one, effects: [] } }, { ...c, submit: { ...one, actor: 'instructor' } },
    { ...c, submit: { ...one, kind: 'drug' } }, { ...c, submit: { ...one, value: 300 } },
    { ...c, submit: { ...one, at: 0 } }, { ...c, submit: { ...one, id: '__proto__' } },
  ]) await follow(invalid, 400)
  await request('follow', { ...guest, interventions: c, snapshot: settings }, 400)
  await request('publish', { ...post, writer: claim, interventions: i }, 410)
  await request('follow', { ...guest, claim: writer, interventions: c }, 410)
  await publish({ ...i, decide: { ...accept(one), at: -1 } }, 400)
  assert.equal((await follow({ ...c, scope: i.scope, submit: one })).error, 'stale-scope')
  assert.equal((await follow({ ...c, after: 1 })).error, 'invalid-cursor')
  const proposal = { ...c, submit: one }
  const submissions = await Promise.all([follow(proposal), follow(proposal)])
  assert.deepEqual(submissions[0].submission, submissions[1].submission)
  assert.equal(submissions[0].submission.pending, true)
  assert.equal((await follow({ ...c, submit: { ...one, value: 8 } })).submission.error, 'id-conflict')
  assert.equal((await follow({ ...c, submit: two })).head, 0)
  assert.equal((await publish({ ...i, decide: accept(two) })).decision.error, 'out-of-order')
  const approval = { ...i, decide: accept(one) }
  const result = await publish(approval)
  assert.equal(result.next.id, two.id)
  assert.deepEqual((await publish(approval)).decision, result.decision)
  assert.equal((await publish({ ...i, decide: accept(one, 43) })).decision.error, 'decision-conflict')
  assert.equal((await follow(proposal)).submission.sequence, 1)
  const accepted = await publish({ ...i, decide: accept(two) })
  assert.deepEqual(accepted.entries.map(x => [x.id, x.sequence, x.at, x.actor]),
    [[one.id, 1, 42, 'candidate'], [two.id, 2, 42, 'candidate']])
  assert.equal(accepted.entries[0].device, c.scope.device)
  for (const secret of [session, writer, claim, ticket]) assert.ok(!JSON.stringify(accepted).includes(secret))
  assert.equal((await follow(c)).entries.length, 2)
  assert.equal((await follow({ ...c, after: 2 })).entries.length, 0)
  assert.equal((await follow({ ...c, after: 1 })).error, 'invalid-cursor')
  assert.equal((await publish(i)).entries.length, 2)
  const declined = probe(1)
  await follow({ ...c, after: 2, submit: declined })
  await publish({ ...i, decide: { ...accept(declined), accept: false } })
  assert.equal((await follow({ ...c, after: 2, watch: declined.id })).rejected.rejection, 'declined')
  const pending = probe(1)
  await follow({ ...c, after: 2, submit: pending })
  const updated = { ...settings, paused: !settings.paused }
  const update = await request('publish', { ...post, sequence: 2, snapshot: updated,
    interventions: { ...i, decide: accept(pending) } }, 200)
  assert.equal(update.interventions.decision.rejection, 'stale-settings')
  assert.equal(update.interventions.head, 2)
  const old = probe(2)
  await follow({ ...c, after: 2, submit: old })
  const reset = { ...i, reset: randomUUID() }
  post.sequence = 2
  const barrier = await publish(reset)
  assert.equal(barrier.scope.generation, 1)
  assert.equal((await publish(reset)).scope.generation, 1)
  assert.equal((await follow({ ...c, submit: old })).error, 'stale-scope')
  assert.deepEqual((await follow(hello)).entries, [])
  assert.equal((await publish({ ...hello, scope: barrier.scope, decide: accept(old) })).decision.error, 'unknown-command')
  await host('end', { session })
  await follow(hello, 410)
  console.log('V3 intervention gateway, ordered commits, retry, authority, settings conflict and reset checks passed.')
}

function sink() {
  const events = [], resets = [], receipts = []
  return {
    events, resets, receipts,
    apply: event => events.push(event), onReset: generation => resets.push(generation),
    onReceipt: receipt => receipts.push(receipt),
  }
}

export async function testInterventionClients({ browser, monitor, tick, call, snapshot, key, loseReply }) {
  const room = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: room.ticket })
  const host = { role: 'instructor', room: room.room, session: room.session }
  const guest = { role: 'candidate', room: room.room, claim }
  const a = sink(), b = sink()
  const teacher = monitor(host, snapshot, a)
  const learner = monitor(guest, snapshot, b)
  const i = teacher.interventions, c = learner.interventions
  const cycle = async () => { await tick(); await tick() }
  assert.equal(c.submit(7, 1), undefined)
  await cycle()
  assert.ok(c.ready && i.ready)
  const first = c.submit(7, 1)
  const second = c.submit(7, 1)
  assert.ok(first && second && first !== second)
  assert.equal(c.decide(first, true, 10), false)
  assert.equal(c.reset(), false)
  loseReply('follow')
  await cycle()
  assert.equal(c.ready, false)
  assert.equal(a.events.length, 0)
  await cycle()
  assert.equal(i.next.id, first)
  assert.equal(i.decide(first, true, 10), true)
  loseReply('publish')
  await cycle()
  assert.equal(a.events.length, 0)
  assert.deepEqual(b.events.map(e => e.id), [first])
  await cycle()
  assert.deepEqual(a.events, b.events)
  assert.equal(i.next.id, second)
  assert.equal(i.decide(second, true, 10), true)
  await cycle()
  assert.deepEqual(a.events, b.events)
  assert.deepEqual(a.events.map(e => e.id), [first, second])
  assert.equal(i.submit(900, 1), undefined)
  const third = i.submit(8, 1)
  await cycle()
  assert.equal(i.next.id, third)
  assert.equal(i.decide(third, true, 10), true)
  await cycle()
  assert.equal(a.events[2].actor, 'instructor')
  assert.deepEqual(a.events, b.events)
  const declined = c.submit(11, 1)
  await cycle()
  await cycle()
  assert.equal(i.decide(declined, false, 10), true)
  await cycle()
  assert.ok(b.receipts.some(e => e.id === declined && e.rejection === 'declined'))
  assert.equal(b.events.length, 3)
  // The original coalescing settings path remains independent of the command cursor.
  learner.requestSetting({ setting: 'peep', value: 6 })
  learner.requestSetting({ setting: 'peep', value: 8 })
  await cycle()
  await cycle()
  await cycle()
  assert.equal(teacher.settings.patient.respiratory.peepCmH2O, 8)
  assert.deepEqual(teacher.settings, learner.settings)
  assert.equal(i.applied, 3)
  assert.equal(c.applied, 3)
  const gap = sink()
  const receiver = browser.createInterventionChannel('candidate', gap)
  const base = { v: 1, scope: c.request().scope, head: 3 }
  receiver.receive({ ...base, entries: [b.events[2]] })
  assert.equal(receiver.applied, 0)
  assert.equal(receiver.ready, false)
  receiver.receive({ ...base, entries: [b.events[0], b.events[1]] })
  receiver.receive({ ...base, entries: b.events })
  assert.deepEqual(gap.events, b.events)
  const old = c.request().scope
  assert.ok(i.reset())
  loseReply('publish')
  await cycle()
  await cycle()
  await cycle()
  assert.deepEqual(a.resets, [1])
  assert.deepEqual(b.resets, [1])
  assert.equal(c.applied, 0)
  c.receive({ ...base, scope: old, entries: b.events })
  assert.equal(c.applied, 0)
  assert.equal(b.events.length, 3)
  const fresh = c.submit(8, 2)
  await cycle()
  await cycle()
  assert.ok(i.decide(fresh, true, 1))
  await cycle()
  assert.equal(b.events.at(-1).sequence, 1)
  assert.equal(b.events.at(-1).generation, 1)
  teacher.disconnect()
  learner.disconnect()
  const recovered = sink()
  const reattached = monitor(host, snapshot, recovered)
  await tick()
  await tick()
  assert.deepEqual(recovered.events, [b.events.at(-1)])
  reattached.disconnect()
  await call('end', { session: room.session })
  console.log('V3 two-client lost replies, same-tick presses, ordered delivery, reset and settings coexistence passed.')
}

// Separate module instances model separate tabs: their ActionRuntime singletons
// must not accidentally share either effects or permission state.
export async function testRestrictedEventRecovery({ monitor, cycle, call, snapshot, key, defs, loseReply }) {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { pinAnaesthCatalogue, createAnaesthActions } from './src/session-management/anaesthActions.ts'
      export { isActionToggleRunning } from './src/edusim/actions/ActionRuntime.ts'` },
    bundle: true, write: false, format: 'esm', platform: 'node', define: { 'import.meta.env': '{}' },
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  const { room, ticket, session } = await (await call('start', {})).json()
  const claim = key()
  assert.equal((await call('join', { claim, ticket })).status, 200)
  const host = { role: 'instructor', room, session }
  const guest = { role: 'candidate', room, claim }
  const event = defs.find(d => d.id === 'bleeding')
  assert.equal(event.candidate_access, 'instructor-only')
  const action = event.id
  const connect = async (link, page) => {
    const { pinAnaesthCatalogue, createAnaesthActions, isActionToggleRunning } = await import(url + '#' + page)
    const pinned = await pinAnaesthCatalogue(defs, 'fallback')
    const noop = () => {}
    const runtime = createAnaesthActions(pinned, noop, noop, noop)
    const receipts = []
    const screen = monitor(link, snapshot, { clinical: runtime.adapter, apply: noop,
      onReset: runtime.adapter.reset, onReceipt: receipt => receipts.push(receipt) })
    return { screen, runtime, receipts, active: () => isActionToggleRunning(action) }
  }
  let instructor = await connect(host, 'host')
  let candidate = await connect(guest, 'guest')
  const verify = (position, granted, active = false) => {
    for (const peer of [instructor, candidate]) {
      assert.equal(peer.screen.interventions.ready, true)
      assert.equal(peer.screen.interventions.applied, position)
      assert.equal(peer.runtime.granted(action), granted)
      assert.equal(peer.active(), active)
    }
  }
  const press = async () => {
    const id = candidate.screen.send(candidate.runtime.command(event, 1, false))
    assert.ok(id)
    for (let i = 0; i < 4; i++) await cycle()
    return candidate.receipts.filter(r => r.id === id && !r.pending)
  }
  const decline = async position => {
    const outcome = await press()
    assert.equal(outcome.length, 1)
    assert.equal(outcome[0].rejection, 'declined')
    verify(position, false)
  }
  const grant = allowed => ({ op: 'grant', action, allowed })
  try {
    await cycle()
    verify(0, false)
    const forged = { ...candidate.screen.interventions.request(),
      submit: { ...grant(true), id: randomUUID(), kind: 'clinical', base: 1 } }
    assert.equal((await call('follow', { claim, sequence: 1, interventions: forged })).status, 400)
    await decline(0)
    assert.ok(instructor.screen.send(grant(true)))
    await cycle()
    loseReply('follow')
    await cycle()
    assert.equal(candidate.screen.interventions.ready, false)
    await cycle()
    verify(1, true)
    candidate.screen.disconnect()
    candidate = await connect(guest, 'guest-granted')
    await cycle()
    verify(1, true)
    assert.deepEqual((await press()).map(r => r.sequence), [2])
    verify(2, true, true)
    assert.deepEqual((await press()).map(r => r.sequence), [3])
    verify(3, true)
    instructor.screen.disconnect()
    instructor = await connect(host, 'host-recovered')
    for (let i = 0; i < 4; i++) await cycle()
    verify(3, true)
    assert.ok(instructor.screen.send(grant(false)))
    // The reattached instructor now polls after the candidate. The next
    // follow, not the publish that accepts the revoke, delivers it.
    await cycle()
    await cycle()
    await cycle()
    verify(4, false)
    candidate.screen.disconnect()
    candidate = await connect(guest, 'guest-revoked')
    await cycle()
    verify(4, false)
    await decline(4)
  } finally {
    instructor.screen.disconnect()
    candidate.screen.disconnect()
    await call('end', { session })
  }
  console.log('V3 restricted event: forged grant, decline, grant, lost reply, both reconnects, start, stop and revocation passed.')
}

export async function testInterventionStorage(snapshot) {
  let stored, failWrite = false
  const state = {
    id: 'fixture', blockConcurrencyWhile: fn => fn(),
    storage: {
      get: () => structuredClone(stored),
      put: (_, value) => {
        if (failWrite) throw new Error('write failed')
        stored = structuredClone(value)
      },
      delete: () => { stored = undefined }, setAlarm() {}, deleteAlarm() {},
    },
  }
  let server = new SessionV3Room(state)
  async function send(action, body, status = 200) {
    const response = await server.fetch(new Request('https://room/' + action, {
      method: 'POST', body: JSON.stringify(body),
    }))
    assert.equal(response.status, status)
    return response.json()
  }
  const { session, ticket } = await send('start', {})
  let claim = 'a'.repeat(64)
  await send('join', { claim, ticket })
  let { writer } = await send('attach', { session })
  let sequence = 1
  const publish = async interventions => (await send('publish', { session, writer, sequence, interventions })).interventions
  const follow = async interventions => (await send('follow', { claim, interventions })).interventions
  const i = { ...hello, scope: (await send('publish', { session, writer, sequence, snapshot, interventions: hello })).interventions.scope }
  const c = { ...hello, scope: (await follow(hello)).scope }
  const first = probe(1)
  await follow({ ...c, submit: first })
  const commit = { ...i, decide: accept(first) }
  failWrite = true
  await assert.rejects(publish(commit), /write failed/)
  failWrite = false
  assert.equal((await follow(c)).head, 0)
  const accepted = await publish(commit)
  server = new SessionV3Room(state)
  assert.deepEqual(await publish(commit), accepted)
  assert.deepEqual((await follow(c)).entries, accepted.entries)
  const abandoned = probe(1)
  await follow({ ...c, submit: abandoned })
  const oldClaim = claim
  claim = 'b'.repeat(64)
  await send('join', { claim, ticket })
  await send('follow', { claim: oldClaim, interventions: c }, 410)
  assert.equal((await follow({ ...c, submit: abandoned })).error, 'stale-scope')
  assert.equal((await publish({ ...i, decide: accept(abandoned) })).decision.rejection, 'disconnected')
  const newGuest = { ...hello, scope: (await follow(hello)).scope }
  assert.deepEqual((await follow(newGuest)).entries, accepted.entries)
  const pending = probe(1)
  await follow({ ...newGuest, submit: pending })
  const oldWriter = writer
  ;({ writer, sequence } = await send('attach', { session }))
  await send('publish', { session, writer: oldWriter, sequence, interventions: i }, 410)
  assert.equal((await publish(i)).error, 'stale-scope')
  const resumed = await publish(hello)
  assert.deepEqual(resumed.entries, accepted.entries)
  assert.equal(resumed.next, undefined)
  assert.equal((await follow({ ...newGuest, submit: pending })).error, 'stale-scope')
  const active = { ...hello, scope: resumed.scope }
  const reset = randomUUID()
  const next = await publish({ ...active, reset })
  const second = await publish({ ...hello, scope: next.scope, reset: randomUUID() })
  const latest = { ...hello, scope: second.scope }
  assert.equal((await publish({ ...latest, reset })).error, 'id-conflict')
  assert.equal((await publish({ ...latest, submit: { ...probe(sequence), id: reset } })).submission.error, 'id-conflict')
  const batch = Array.from({ length: 32 }, () => probe(sequence))
  for (const submit of batch) assert.equal((await publish({ ...latest, submit })).submission.pending, true)
  assert.equal((await publish({ ...latest, submit: probe(sequence) })).submission.error, 'queue-full')
  for (const item of batch) await publish({ ...latest, decide: accept(item) })
  const page = await follow(hello)
  assert.deepEqual(page.entries.map(x => x.id), batch.slice(0, 16).map(x => x.id))
  const rest = await follow({ ...hello, scope: page.scope, after: 16 })
  assert.deepEqual(rest.entries.map(x => x.id), batch.slice(16).map(x => x.id))
  assert.equal((await follow({ ...hello, scope: page.scope, after: 32 })).entries.length, 0)
  stored.expires = 0
  await send('follow', { claim, interventions: hello }, 410)
  assert.equal(stored, undefined)
  console.log('V3 durable write, restart, claim and writer fencing, bounded queue, paged acknowledgements and expiry passed.')
}
