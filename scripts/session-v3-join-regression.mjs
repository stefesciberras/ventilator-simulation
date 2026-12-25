import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'

const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'))
assert.ok(config.durable_objects.bindings.some(b => b.name === 'SESSION_V3_ROOMS' && b.class_name === 'SessionV3Room'))
assert.ok(config.migrations.some(m => m.new_sqlite_classes?.includes('SessionV3Room')))
const origin = 'https://lobby.example.invalid'
const key = () => randomBytes(32).toString('hex')
const { outputFiles } = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import worker from './worker/index.ts'
      import { DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_PUBLISHABLE_KEY } from './src/session/defaultSupabase.ts'
      export { SessionV3Room } from './worker/index.ts'
      export default worker
      // Only Supabase's response is stubbed. All request routing and room
      // storage use the deployed Worker code and a real local Durable Object.
      globalThis.fetch = async (target, { headers }) => {
        if (target !== DEFAULT_SUPABASE_URL + '/auth/v1/user' || headers.apikey !== DEFAULT_SUPABASE_PUBLISHABLE_KEY) throw Error()
        const token = headers.authorization.slice(7)
        if (token === 'offline') return new Response(null, { status: 503 })
        if (!['first','second','anonymous'].includes(token)) return new Response(null, { status: 401 })
        return Response.json({
          id: token === 'second' ? '01234567-aaaa-4444-bbbb-012345678901' : '01234567-bbbb-4444-aaaa-012345678901',
          email: 'test@example.invalid', is_anonymous: token === 'anonymous',
        })
      }`,
  },
  format: 'esm', bundle: true, write: false, platform: 'browser',
})
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: outputFiles[0].text, compatibilityDate: config.compatibility_date,
  durableObjects: { SESSION_V3_ROOMS: { className: 'SessionV3Room', useSQLite: true } },
}))
async function request(action, fields, status, token, site = origin) {
  const headers = { origin: site, 'content-type': 'application/json' }
  if (token) headers.authorization = 'Bearer ' + token
  const response = await mf.dispatchFetch(origin + '/api/session-v3/' + action, {
    method: 'POST', headers, body: JSON.stringify(fields),
  })
  assert.equal(response.status, status, action)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  return response.json()
}
const host = (action, fields = {}, status = 200) => request(action, fields, status, 'first')
try {
  await request('start', { role: 'instructor' }, 401)
  await request('start', {}, 401, 'invalid')
  await request('start', {}, 401, 'anonymous')
  await request('start', {}, 503, 'offline')
  await request('start', {}, 403, 'first', 'https://other.invalid')
  await request('start', { name: 'a'.repeat(2500) }, 400, 'first')
  await request('patient', {}, 404, 'first')
  assert.deepEqual(await host('resume'), { session: null })
  const created = await host('start')
  const { room, ticket, watch, session, revision } = created
  assert.ok([room, ticket, watch, session].every(v => /^[a-f0-9]{64}$/.test(v)))
  assert.equal(created.pending, true)
  assert.equal((await host('start')).session, session)
  assert.equal((await host('resume')).ticket, undefined)
  const check = { room, session, watch }
  await request('observe', { ...check, watch: key() }, 410)
  await request('replace', { room, session, revision }, 410, 'second')
  await request('end', { room, session }, 410, 'second')
  await request('end', { room, session }, 401)
  await request('join', { room, ticket, claim: key(), name: ' ' }, 400)
  const attempts = ['One', 'Two'].map(name => ({ room, ticket, name, claim: key() }))
  const results = await Promise.all(attempts.map(async body => {
    const response = await mf.dispatchFetch(origin + '/api/session-v3/join', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    return response.status
  }))
  assert.deepEqual([...results].sort(), [200, 410])
  const winner = attempts[results.indexOf(200)]
  const member = { room, claim: winner.claim }
  const joined = await request('join', winner, 200)
  assert.deepEqual(joined, { joined: true, name: winner.name })
  const presence = await request('observe', check, 200)
  assert.equal(presence.candidate, winner.name)
  assert.equal(presence.pending, false)
  assert.equal(presence.watch, undefined)
  assert.equal(presence.ticket, undefined)
  await request('heartbeat', { room, claim: key() }, 410)
  assert.deepEqual(await request('heartbeat', member, 200), joined)
  const replacement = await host('replace', { session, revision })
  await host('replace', { session, revision }, 409)
  await request('heartbeat', member, 410)
  await request('join', winner, 410)
  const next = { room, ticket: replacement.ticket, claim: key(), name: 'Candidate' }
  await request('join', next, 200)
  await request('leave', { room, claim: next.claim }, 200)
  await request('join', next, 410)
  assert.equal((await request('observe', check, 200)).candidate, null)
  const last = await host('replace', { session, revision: replacement.revision })
  await request('join', { ...next, ticket: last.ticket }, 200)
  await host('end', { session })
  await request('heartbeat', { room, claim: next.claim }, 410)
  await request('observe', check, 410)
  const newRoom = await host('start')
  assert.notEqual(newRoom.session, session)
  await host('end', { session }, 410)
  await host('end', { session: newRoom.session })
} finally {
  await mf.dispose()
}

// Test lease and session expiration without waiting or touching production.
let stored
const storage = {
  get: async () => stored, put: async (_, value) => { stored = value },
  delete: async () => { stored = null }, setAlarm: async () => {},
}
const local = new SessionV3Room({ id: key(), storage, blockConcurrencyWhile: fn => fn() })
const call = (action, body) => local.fetch(new Request(origin + '/' + action, { method: 'POST', body: JSON.stringify(body) }))
const opened = await (await call('start', {})).json()
const claim = key()
await call('join', { claim, name: 'Candidate', ticket: opened.ticket })
stored.candidate.until = Date.now() - 1
assert.equal((await call('heartbeat', { claim })).status, 410)
assert.equal(stored.candidate, null)
stored.expires = Date.now() - 1
await local.alarm()
assert.equal(stored, null)
console.log('V3 instructor verification, single candidate, replacement, expiry and disconnect checks passed.')

// Exercise the browser's real invitation and request helpers with a tab-local store.
const client = await build({
  entryPoints: ['src/session-management/simulationRoom.ts'],
  bundle: true, write: false, format: 'esm', platform: 'browser',
  plugins: [{
    name: 'stub-session',
    setup(build) {
      build.onResolve({ filter: /session\/supabase$/ }, () => ({ path: 'stub', namespace: 'stub' }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
        contents: 'export const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: "mock-instructor" } } }) } }',
      }))
    },
  }],
})
const browser = await import('data:text/javascript;base64,' + Buffer.from(client.outputFiles[0].contents).toString('base64'))
const tab = new Map()
globalThis.sessionStorage = {
  setItem: (id, value) => tab.set(id, value), getItem: id => tab.get(id), removeItem: id => tab.delete(id),
}
globalThis.location = { origin }
globalThis.location = new URL(browser.inviteUrl(opened))
globalThis.history = { replaceState: (_state, _title, url) => { globalThis.location = new URL(url, origin) } }
assert.equal(location.search, '?sessionMode=simulation&join=1')
assert.ok(!location.href.includes(opened.watch))
const guest = browser.readCandidate()
assert.equal(guest.ticket, opened.ticket)
assert.equal(location.hash, '')
assert.equal(location.href.includes(opened.ticket), false)
assert.deepEqual(browser.readCandidate(), guest)
browser.saveCandidate({ room: guest.room, claim: guest.claim })
assert.equal(browser.readCandidate().ticket, undefined)
browser.saveCandidate(null)
assert.equal(browser.readCandidate(), null)
let sent
globalThis.fetch = async (url, options) => {
  sent = { url, options }
  return Response.json({ joined: true })
}
await browser.roomRequest('join', guest)
assert.equal(sent.url, '/api/session-v3/join')
assert.equal(sent.options.headers.authorization, undefined)
assert.equal(sent.options.cache, 'no-store')
await browser.roomRequest('start', {}, true)
assert.equal(sent.options.headers.authorization, 'Bearer mock-instructor')
assert.equal(sent.options.body, '{}')
console.log('V3 browser invitation, tab recovery and request isolation checks passed.')
