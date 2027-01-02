import { factoryDisplay } from '../src/configuration/displayPin.mjs'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { readFile } from 'node:fs/promises'
import { randomBytes, generateKeyPairSync, sign } from 'node:crypto'
import { createAlarmLimitSet, edumonAlarmLimits } from '../src/edumon/alarmLimits.mjs'
import { validSetting, settingValue, withFiSevo, isFiSevoOnlyChange } from '../src/session-management/anaesthSnapshot.mjs'
import { testInterventions, testInterventionClients, testInterventionStorage, testRestrictedEventRecovery } from './session-v3-intervention-regression.mjs'
import { createSessionClock } from '../src/core/sessionClock.mjs'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'
import { codeDirectory, codeLifetime, requestLifetime } from '../worker/sessionV3Codes.mjs'
import { validExchange, exchange } from '../worker/sessionV3Interventions.mjs'
import { exchangeTof } from '../worker/sessionV3Tof.mjs'
import { exchangeNibp } from '../worker/sessionV3Nibp.mjs'

// A future pair must not require new storage, validation or merge logic.
{
  const catalog = JSON.parse(await readFile('src/alarms/alarmConfig.json', 'utf8')).monitorLimits
  const { defaults, definitions } = edumonAlarmLimits
  assert.deepEqual(defaults, { heartRateLow: 50, heartRateHigh: 120, mapLow: 60, mapHigh: 110, spo2Low: 90, spo2High: 100,
    systolicLow: 90, systolicHigh: 180, diastolicLow: 50, diastolicHigh: 100,
    etco2Low: 30, etco2High: 50, respiratoryRateLow: 8, respiratoryRateHigh: 30,
    temperatureLow: 35.5, temperatureHigh: 38 })
  assert.deepEqual(definitions.map(d => d.id), ['heart-rate', 'systolic', 'diastolic', 'map', 'spo2', 'etco2', 'respiratory-rate', 'temperature'])
  assert.ok(edumonAlarmLimits.valid(defaults))
  assert.ok(edumonAlarmLimits.valid({ ...defaults, mapLow: 110 }))
  for (let tick = 300; tick <= 420; tick++) {
    const value = tick / 10
    assert.ok(edumonAlarmLimits.valid({ ...defaults, temperatureLow: value, temperatureHigh: value }))
  }
  for (const value of [null, undefined, '35.5', NaN, Infinity, 29.9, 35.55, 35.50001, 42.1]) {
    assert.equal(edumonAlarmLimits.valid({ ...defaults, temperatureLow: value, temperatureHigh: 42 }), false)
  }
  const extended = createAlarmLimitSet({
    ...catalog, example: { id: 'example', label: 'Example', unit: 'u', min: 0, max: 50, step: 5, defaultLow: 10, defaultHigh: 40 },
  })
  const legacy = { ...defaults, heartRateLow: 45, ignored: true }
  const restored = extended.restore(legacy)
  assert.deepEqual(restored, { ...defaults, heartRateLow: 45, exampleLow: 10, exampleHigh: 40 })
  assert.equal(extended.definitions.at(-1).highKey, 'exampleHigh')
  assert.ok(extended.valid(restored))
  assert.equal(extended.valid(defaults), false)
  assert.equal(extended.valid({ ...restored, exampleLow: 11 }), false)
  assert.equal(extended.valid({ ...restored, exampleHigh: 5 }), false)
  assert.equal(edumonAlarmLimits.valid(restored), false)
  const candidate = { ...restored, exampleHigh: 35, mapLow: 65 }
  const instructor = { ...restored, exampleLow: 15 }
  assert.equal(extended.same(restored, instructor), false)
  assert.deepEqual(extended.merge(restored, instructor, candidate), { ...instructor, mapLow: 65 })
  assert.deepEqual(extended.merge(restored, restored, candidate), candidate)
}
const config = JSON.parse(await readFile('wrangler.jsonc', 'utf8'))
assert.ok(config.durable_objects.bindings.some(b => b.name === 'SESSION_V3_ROOMS' && b.class_name === 'SessionV3Room'))
assert.ok(config.migrations.some(m => m.new_sqlite_classes?.includes('SessionV3Room')))
const origin = 'https://lobby.example.invalid'
const key = () => randomBytes(32).toString('hex')
// The test issuer signs short-lived tokens locally. Only its public key
// enters the Worker, and the real SDK must verify the signature.
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'v3-test', alg: 'ES256', use: 'sig' }
const issuer = "https://meigiiqcrvwxcgapzxxi.supabase.co/auth/v1"
const base64 = value => Buffer.from(JSON.stringify(value)).toString('base64url')
const now = Math.floor(Date.now() / 1000)
function signed(overrides = {}, kid = jwk.kid) {
  const claims = {
    iss: issuer, aud: 'authenticated', role: 'authenticated', is_anonymous: false,
    email: 'test@example.invalid', exp: now + 3600, iat: now,
    sub: '01234567-bbbb-4444-aaaa-012345678901', ...overrides,
  }
  const input = base64({ alg: 'ES256', kid, typ: 'JWT' }) + '.' + base64(claims)
  return input + '.' + sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
}
const first = signed()
const tokens = {
  first, second: signed({ sub: '01234567-aaaa-4444-bbbb-012345678901' }),
  anonymous: signed({ is_anonymous: true }), expired: signed({ exp: now - 60 }),
  early: signed({ nbf: now + 3600 }), invalid: 'not-a-token', missing: signed({ email: '' }),
  wrongProject: signed({ iss: 'https://other.invalid/auth/v1' }), wrongAudience: signed({ aud: 'other' }),
  wrongRole: signed({ role: 'anon' }), unknownKey: signed({}, 'unknown'),
  altered: first.split('.')[0] + '.' + base64({ sub: '01234567-aaaa-4444-bbbb-012345678901', exp: now + 3600 }) + '.' + first.split('.')[2],
}
const keyModule = await build({
  entryPoints: ['worker/sessionV3SigningKeys.mjs'], format: 'esm', bundle: true, write: false,
})
const { keysForBuild } = await import('data:text/javascript;base64,' + Buffer.from(keyModule.outputFiles[0].contents).toString('base64'))
const cloud = { WORKERS_CI: '1', WORKERS_CI_BRANCH: 'main' }
let keyRequests = 0
const getKeys = async (target, options) => {
  keyRequests++
  assert.equal(target, issuer + '/.well-known/jwks.json')
  assert.equal(options.headers.authorization, undefined)
  return Response.json({ keys: [jwk, { ...jwk, d: 'not-public' }] })
}
assert.deepEqual(await keysForBuild({}, getKeys), [])
assert.deepEqual(await keysForBuild({ ...cloud, WORKERS_CI_BRANCH: 'test' }, getKeys), [])
assert.equal(keyRequests, 0)
const prefetched = await keysForBuild(cloud, getKeys)
assert.equal(keyRequests, 1)
const { use, ...signingKey } = jwk
assert.deepEqual(prefetched, [signingKey])
assert.deepEqual(await keysForBuild(cloud, async () => { throw Error('offline') }), [])
const workerBuild = {

  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import worker from './worker/index.ts'
      import { DEFAULT_SUPABASE_URL } from './src/session/defaultSupabase.ts'
      export { SessionV3Room } from './worker/index.ts'
      export default {
        fetch(request, env) {
          // Simulate deployment failures without changing the production gateway.
          const fault = request.headers.get('x-test-fault')
          keyFault = fault
          if (fault === 'unconfigured') return worker.fetch(request, {})
          if (fault === 'storage' || fault === 'room-response') {
            return worker.fetch(request, { SESSION_V3_ROOMS: {
              idFromName: () => ({}), get: () => ({ fetch: async () => {
                if (fault === 'storage') throw new Error('private storage detail')
                return new Response('private storage detail', { status: 500 })
              } }),
            } })
          }
          return worker.fetch(request, env)
        },
      }
      // Only Supabase's response is stubbed. All request routing and room
      // storage use the deployed Worker code and a real local Durable Object.
      let keyFault, requests = 0
      globalThis.fetch = async (target, { headers }) => {
        if (target !== DEFAULT_SUPABASE_URL + '/auth/v1/.well-known/jwks.json' ||
          headers.authorization || headers.apikey) throw Error('Unexpected public key request')
        if (keyFault === 'network') throw new Error('private auth detail')
        if (keyFault === 'malformed') return new Response('unexpected upstream content')
        if (keyFault === 'offline') return new Response(null, { status: 503 })
        if (requests++ === 0) return new Response(null, { status: 502 })
        return Response.json({ keys: [${JSON.stringify(jwk)}] })
      }`,
  },
  format: 'esm', bundle: true, write: false, platform: 'browser',
}
const { outputFiles } = await build(workerBuild)
const bundled = await build({ ...workerBuild, define: { __V3_PUBLIC_KEYS__: JSON.stringify(prefetched) } })
const production = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: bundled.outputFiles[0].text, compatibilityDate: config.compatibility_date,
  durableObjects: { SESSION_V3_ROOMS: { className: 'SessionV3Room', useSQLite: true } },
}))
try {
  const buildInfo = await production.dispatchFetch(origin + '/api/build')
  assert.equal(buildInfo.status, 200)
  assert.match(buildInfo.headers.get('cache-control'), /no-store/)
  const { version } = await buildInfo.json()
  for (const file of ['src/appVersion.ts', 'src/edumon/appVersion.ts']) {
    assert.ok((await readFile(file, 'utf8')).includes("'" + version + "'"))
  }
  assert.match(await readFile('public/_headers', 'utf8'), /Cache-Control: no-store/)
  for (const [token, expected] of [[first, 200], [tokens.altered, 401], [tokens.anonymous, 401]]) {
    const response = await production.dispatchFetch(origin + '/api/session-v3/start', {
      method: 'POST', headers: { origin, authorization: 'Bearer ' + token, 'content-type': 'application/json', 'x-test-fault': 'network' },
      body: '{}',
    })
    assert.equal(response.status, expected)
    if (expected === 200) assert.ok((await response.json()).ticket)
  }
} finally {
  await production.dispose()
}
console.log('V3 build-time public keys and network-independent instructor verification passed.')
const mf = new Miniflare(convertV4MiniflareOptions({
  modules: true, script: outputFiles[0].text, compatibilityDate: config.compatibility_date,
  durableObjects: { SESSION_V3_ROOMS: { className: 'SessionV3Room', useSQLite: true } },
}))
async function request(action, fields, status, token, site = origin, fault) {
  const headers = { origin: site, 'content-type': 'application/json' }
  if (fault) headers['x-test-fault'] = fault
  if (token) headers.authorization = 'Bearer ' + (tokens[token] ?? token)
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
  for (const token of ['offline', 'network', 'malformed']) {
    const error = await request('start', {}, 503, 'first', origin, token)
    assert.match(error.error, /V3-AUTH/)
    assert.doesNotMatch(error.error, /private|unexpected|offline|network|malformed/)
  }
  for (const token of ['invalid', 'anonymous', 'expired', 'early', 'missing', 'wrongProject', 'wrongAudience', 'wrongRole', 'unknownKey', 'altered']) {
    await request('start', {}, 401, token)
  }
  for (const fault of ['storage', 'room-response', 'unconfigured']) {
    const error = await request('start', {}, 503, 'first', origin, fault)
    assert.match(error.error, fault === 'unconfigured' ? /V3-CONFIG/ : /V3-ROOM/)
    assert.doesNotMatch(error.error, /private|first/)
  }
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
  await request('join', { room, ticket, claim: 'invalid' }, 400)
  await request('join', { room, ticket: key(), claim: key() }, 410)
  const attempts = [key(), key()].map(claim => ({ room, ticket, claim }))
  const results = await Promise.all(attempts.map(body => request('join', body, 200)))
  assert.ok(results.every(result => result.joined))
  const active = await Promise.all(attempts.map(({ claim }) => mf.dispatchFetch(origin + '/api/session-v3/heartbeat', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ room, claim }),
  })))
  assert.deepEqual(active.map(response => response.status).sort(), [200, 410])
  const winner = attempts[active.findIndex(response => response.status === 200)]
  await request('join', attempts.find(attempt => attempt !== winner), 410)
  await request('heartbeat', { room, claim: winner.claim, resume: 'yes' }, 400)
  await request('heartbeat', { room, claim: winner.claim, resume: true }, 200)
  const member = { room, claim: winner.claim }
  const joined = await request('join', winner, 200)
  assert.deepEqual(joined, { joined: true, name: 'Candidate' })
  await request('join', { ...winner, ticket: key() }, 410)
  const presence = await request('observe', check, 200)
  assert.equal(presence.candidate, 'Candidate')
  assert.equal(presence.pending, false)
  assert.equal(presence.watch, undefined)
  assert.equal(presence.ticket, undefined)
  await request('heartbeat', { room, claim: key() }, 410)
  assert.deepEqual(await request('heartbeat', member, 200), joined)
  const settings = { patient: { heartRate: 91, rhythm: 'sinus', systolicPressure: 122, diastolicPressure: 68,
    spo2: 98, peripheralPerfusion: 1 }, paused: false, speed: 1, transition: 5 }
  const follow = (sequence, status = 200) => request('follow', { ...member, sequence }, status)
  assert.equal((await follow(0)).online, false)
  await request('attach', { session }, 401)
  await request('attach', { session }, 410, 'second')
  const control = await host('attach', { session })
  const post = { room, session, writer: control.writer, sequence: 1, snapshot: settings }
  await request('publish', { ...post, writer: watch }, 410)
  await request('publish', { ...post, writer: winner.claim }, 410)
  await request('publish', { ...post, snapshot: { ...settings, actionCommand: {} } }, 400)
  await request('publish', { ...post, snapshot: { ...settings, patient: {} } }, 400)
  assert.deepEqual(await request('publish', post, 200), { sequence: 1, candidate: 'Candidate' })
  assert.equal((await request('publish', post, 200)).sequence, 1)
  assert.deepEqual(await follow(0), { online: true, sequence: 1, snapshot: settings })
  assert.deepEqual(await follow(1), { online: true, sequence: 1 })
  // The writer, not the invitation or a role supplied by the browser,
  // authorises these commands. Unknown keys cannot change clinical settings.
  const display = (await request('publish', { ...post, candidateDisplay: true }, 200)).candidateDisplay
  const displayRequest = { scope: display.scope, generation: 0, revision: 1, changes: { 'monitor-inv-bp': true } }
  await request('follow', { ...member, sequence: 1, candidateDisplay: displayRequest }, 400)
  await request('publish', { ...post, writer: winner.claim, candidateDisplay: displayRequest }, 410)
  for (const changes of [{}, { 'monitor-bis': 1 }, { 'monitor-temp': 'true' }, { 'monitor-inv-bp': true, paused: true },
    { 'monitor-unknown': true }, { heartRate: 60 }, { 'monitor-capnography': null }, ['monitor-bis']])
    await request('publish', { ...post, candidateDisplay: { ...displayRequest, changes } }, 400)
  for (const invalid of [{ ...displayRequest, generation: -1 }, { ...displayRequest, revision: 0 },
    { ...displayRequest, scope: 'bad' }, { ...displayRequest, role: 'instructor' }])
    await request('publish', { ...post, candidateDisplay: invalid }, 400)
  const acceptedDisplay = await request('publish', { ...post, candidateDisplay: displayRequest }, 200)
  assert.equal(acceptedDisplay.sequence, 1)
  assert.deepEqual(acceptedDisplay.candidateDisplay.commands, { 'monitor-inv-bp': { revision: 1, enabled: true } })
  assert.deepEqual((await follow(1)).candidateDisplay, acceptedDisplay.candidateDisplay)
  assert.deepEqual((await request('publish', { ...post, candidateDisplay: displayRequest }, 200)).candidateDisplay, acceptedDisplay.candidateDisplay)
  // Exercise the real gateway and room. Only publish can commit a limit change.
  const values = { ...edumonAlarmLimits.defaults, heartRateLow: 45, heartRateHigh: 130, mapLow: 55, mapHigh: 105, spo2Low: 92, spo2High: 100 }
  const limits = { revision: 0, values }
  const hostLimits = await request('publish', { ...post, alarmLimits: limits }, 200)
  assert.deepEqual(hostLimits.alarmLimits, { revision: 1, values })
  assert.equal(hostLimits.sequence, 1)
  const proposal = { revision: 1, values: { ...values, mapLow: 65 } }
  const follower = { ...member, sequence: 1, alarmLimits: proposal }
  await request('follow', { ...follower, claim: key() }, 410)
  await request('publish', { ...post, writer: key(), alarmLimits: proposal }, 410)
  await request('heartbeat', follower, 400)
  const adjustment = { id: crypto.randomUUID(), key: 'mapLow', from: 55, to: 65, simulationTime: 22.1 }
  for (const invalid of [{ ...limits, revision: -1 }, { ...limits, silenceUntil: 1000 },
    { revision: 1, after: -1 }, { revision: 1, logId: 7 }, { revision: 1, completed: [null] },
    ...[{ actor: 'instructor' }, { id: 'invalid' }, { key: 'silence' }, { from: 65 }, { to: 65.5 },
      { simulationTime: -1 }, { simulationTime: null }].map(patch => ({ revision: 1, completed: [{ ...adjustment, ...patch }] })),
    { revision: 1, values: { mapLow: 65 } }, ...[
      { heartRateLow: 19 }, { heartRateHigh: 251 }, { mapLow: 19 }, { mapHigh: 181 },
      { spo2Low: 49 }, { spo2High: 101 }, { heartRateLow: 131 }, { mapLow: 60.5 },
      { systolicLow: 39 }, { systolicHigh: 221 }, { diastolicLow: 19 }, { diastolicHigh: 141 },
      { systolicLow: 181 }, { diastolicHigh: 49 }, { diastolicLow: 50.5 }, { tab: 'CVS' },
      { etco2Low: -1 }, { etco2High: 121 }, { etco2Low: 30.5 }, { etco2Low: 51 },
      { respiratoryRateLow: -1 }, { respiratoryRateHigh: 41 }, { respiratoryRateHigh: 7 }, { respiratoryRateLow: 7.5 },
      { temperatureLow: 29.9 }, { temperatureHigh: 42.1 }, { temperatureLow: 35.55 },
      { temperatureHigh: 35.4 }, { temperatureLow: '35.5' }, { temperatureHigh: null },
      { spo2Low: '90' }, { silenced: true }, { sound: false },
    ].map(patch => ({ revision: 1, values: { ...values, ...patch } }))]) {
    await request('follow', { ...follower, alarmLimits: invalid }, 400)
    await request('publish', { ...post, alarmLimits: invalid }, 400)
  }
  const proposed = await request('follow', follower, 200)
  assert.equal(proposed.alarmLimits.pending, true)
  assert.deepEqual(proposed.alarmLimits.values, values)
  const commit = { ...post, alarmLimits: { revision: 1, values: { ...values, heartRateHigh: 145 } } }
  const published = await request('publish', commit, 200)
  const expected = { revision: 2, values: { ...values, mapLow: 65, heartRateHigh: 145 } }
  assert.deepEqual(published.alarmLimits, expected)
  assert.equal(published.sequence, 1)
  assert.deepEqual((await request('publish', commit, 200)).alarmLimits, expected)
  assert.equal((await request('follow', follower, 200)).alarmLimits.pending, false)
  const sub = await request('follow', { ...member, sequence: 1, tof: true }, 200)
  const activation = { scope: sub.tof.scope, revision: 1 }
  assert.equal(sub.tof.revision, 0)
  const accepted = await request('follow', { ...member, sequence: 1, tof: activation }, 200)
  assert.equal(accepted.tof.revision, 1)
  assert.equal(accepted.tof.reading, undefined)
  const relay = await request('publish', { ...post, tof: true }, 200)
  assert.equal(relay.tof.revision, 1)
  assert.ok(relay.tof.startedAt)
  await request('publish', { ...post, tof: activation }, 400)
  await request('heartbeat', { ...member, tof: activation }, 400)
  await request('follow', { ...member, claim: key(), tof: activation }, 410)
  for (const invalid of [{ ...activation, scope: 'bad' }, { ...activation, revision: 0 },
    { ...activation, reading: { count: 5, ratio: 0 } }, { ...activation, reading: { count: 2, ratio: 1 } },
    { ...activation, reading: { count: 4, ratio: 1.1 } }, { ...activation, patient: settings.patient }]) {
    await request('follow', { ...member, sequence: 1, tof: invalid }, 400)
  }
  const cuff = { revision: 0, command: '2m' }
  const sample = { systolic: 120, diastolic: 75, mean: 90 }
  for (const invalid of [{ ...cuff, command: '1m' }, { ...cuff, speed: 4 }, { ...cuff, sample },
    { revision: -1 }, { revision: 0, command: 'stat', patient: settings.patient }]) {
    await request('follow', { ...member, sequence: 1, nibp: invalid }, 400)
  }
  await request('publish', { ...post, nibp: { revision: 0, sample: { ...sample, mean: 5 } } }, 400)
  const requested = await request('follow', { ...member, sequence: 1, nibp: cuff }, 200)
  assert.equal(requested.nibp.requested, true)
  const started = await request('publish', { ...post, nibp: { revision: requested.nibp.revision, sample } }, 200)
  assert.equal(started.nibp.cycle, 1)
  assert.equal(started.nibp.reading, undefined)
  assert.equal(started.nibp.active.sample, undefined)
  assert.equal(started.sequence, 1)
  assert.deepEqual((await request('follow', { ...member, sequence: 1, nibp: cuff }, 200)).nibp.active, started.nibp.active)
  assert.equal((await request('observe', check, 200)).snapshot, undefined)
  const propose = { ...member, sequence: 1, base: 1, change: { setting: 'fio2', value: 45 } }
  for (const change of [
    { setting: 'mode', value: 'APRV' }, { setting: 'mode', value: 'unknown' },
    { setting: 'rate', value: 16 }, { setting: 'pressureSupport', value: 10 },
    { setting: 'heartRate', value: 60 }, { setting: 'paused', value: true },
    { setting: 'fio2', value: 20 }, { setting: 'fio2', value: 101 }, { setting: 'fio2', value: 60.5 },
    { setting: 'peep', value: -1 }, { setting: 'peep', value: 21 }, { setting: 'peep', value: 8, speed: 4 },
  ]) await request('follow', { ...propose, change }, 400)
  await request('follow', { ...propose, claim: key() }, 410)
  await request('follow', { ...propose, snapshot: settings }, 400)
  await request('follow', { ...propose, writer: winner.claim }, 400)
  assert.equal((await request('follow', { ...propose, base: 0 }, 200)).pending, false)
  assert.equal((await request('follow', propose, 200)).pending, true)
  assert.equal((await request('follow', propose, 200)).pending, true)
  assert.equal((await request('follow', { ...propose, change: { setting: 'peep', value: 6 } }, 200)).pending, false)
  assert.deepEqual((await follow(0)).snapshot, settings)
  assert.deepEqual((await request('publish', { ...post, snapshot: undefined }, 200)).change, propose.change)
  const paused = { ...settings, paused: true, speed: 2 }
  await request('publish', { ...post, snapshot: paused }, 409)
  await request('publish', { ...post, sequence: 2, snapshot: paused }, 200)
  await request('publish', post, 409)
  assert.equal((await request('follow', propose, 200)).pending, false)
  // Even the correct revision cannot submit a new setting while paused.
  assert.equal((await request('follow', { ...propose, base: 2 }, 200)).pending, false)
  const recovered = await host('attach', { session })
  assert.equal(recovered.sequence, 3)
  assert.deepEqual(recovered.alarmLimits, expected)
  assert.deepEqual(recovered.snapshot, paused)
  assert.equal((await follow(0)).online, false)
  await request('publish', { ...post, sequence: 3 }, 410)
  const resumed = await request('publish', { room, session, writer: recovered.writer, sequence: recovered.sequence }, 200)
  assert.equal(resumed.change, undefined)
  assert.equal((await request('follow', { ...propose, base: 2 }, 200)).pending, false)
  assert.deepEqual((await follow(0)).snapshot, paused)
  // Reopening never changes the expiry or the instructor's snapshot.
  const reopened = { room, ticket, claim: key() }
  await request('join', reopened, 200)
  await follow(0, 410)
  const reconnected = await request('follow', { room, claim: reopened.claim, sequence: 0 }, 200)
  assert.equal(reconnected.candidateDisplay, undefined)
  const staleDisplay = await request('publish', { room, session, writer: recovered.writer, sequence: recovered.sequence, candidateDisplay: displayRequest }, 200)
  assert.notEqual(staleDisplay.candidateDisplay.scope, display.scope)
  assert.equal(staleDisplay.candidateDisplay.revision, 0)
  assert.deepEqual(reconnected.snapshot, paused)
  assert.equal((await request('observe', check, 200)).expires, created.expires)
  const replacement = await host('replace', { session, revision })
  await request('follow', { room, claim: reopened.claim, sequence: 0 }, 410)
  await request('join', reopened, 410)
  await follow(0, 410)
  await host('replace', { session, revision }, 409)
  await request('heartbeat', member, 410)
  await request('join', winner, 410)
  const next = { room, ticket: replacement.ticket, claim: key() }
  await request('join', next, 200)
  await request('leave', { room, claim: next.claim }, 200)
  await request('heartbeat', { room, claim: next.claim }, 410)
  assert.equal((await request('observe', check, 200)).candidate, null)
  await request('join', next, 200)
  const last = await host('replace', { session, revision: replacement.revision })
  await request('join', { ...next, ticket: last.ticket }, 200)
  await host('end', { session })
  await request('heartbeat', { room, claim: next.claim }, 410)
  await request('observe', check, 410)
  await request('join', { ...next, ticket: last.ticket }, 410)
  const newRoom = await host('start')
  assert.notEqual(newRoom.session, session)
  await host('end', { session }, 410)
  await host('end', { session: newRoom.session })
  // Exercise the same signed instructor and actual Worker/DO routing as QR.
  {
    const room = await host('start')
    const { session, revision, ticket, watch } = room
    const scope = { session, revision }
    const issue = () => host('issue-code', scope)
    const { code, codeExpires } = await issue()
    assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/)
    assert.ok(codeExpires > Date.now() && codeExpires <= Date.now() + codeLifetime)
    assert.equal((await host('resume')).code, code)
    const observe = () => request('observe', { room: room.room, session, watch }, 200)
    assert.equal((await observe()).code, undefined)
    await request('issue-code', scope, 401)
    await request('issue-code', scope, 410, 'second')
    for (const action of ['reserve-code', 'lookup-code', 'limit-code'])
      await request(action, { code, room: room.room }, 404)
    const claim = key()
    for (const invalid of ['ABC', 'OOO000', 'ABCDEF7', 123456, null])
      await request('request-code', { code: invalid, claim }, 400)
    await request('request-code', { code, claim: 'invalid' }, 400)
    await request('request-code', { code, claim }, 403, undefined, 'https://other.invalid')
    const wait = async (value, claimant) => {
      const result = await request('request-code', { code: value, claim: claimant }, 200)
      assert.deepEqual(Object.keys(result).sort(), ['requestId', 'room'])
      assert.equal(result.room, room.room)
      assert.match(result.requestId, /^[A-F0-9]{8}$/)
      return { ...result, claim: claimant }
    }
    const first = await wait(code, claim)
    assert.deepEqual(await wait(code, claim), first)
    assert.equal((await observe()).codeRequest, first.requestId)
    assert.equal((await observe()).candidate, null)
    await request('request-code', { code, claim: key() }, 409)
    await request('follow', { ...first, sequence: 0 }, 410)
    await request('heartbeat', { ...first, resume: true }, 410)
    await request('code-status', { ...first, claim: key() }, 410)
    assert.deepEqual(await request('code-status', first, 200), { waiting: true })
    const approval = { ...scope, requestId: first.requestId }
    await request('approve-code', approval, 401)
    await request('approve-code', approval, 410, 'second')
    await host('approve-code', { ...approval, revision: revision + 1 }, 409)
    await host('decline-code', approval)
    await request('code-status', first, 410)
    const next = await wait(code, key())
    await host('approve-code', approval, 409)
    await request('cancel-code', { ...next, claim }, 410)
    assert.deepEqual(await request('cancel-code', next, 200), { cancelled: true })
    await request('code-status', next, 410)
    const approved = await wait(code, key())
    const accepted = await host('approve-code', { ...scope, requestId: approved.requestId })
    assert.equal(accepted.candidate, 'Candidate')
    assert.equal(accepted.code, undefined)
    assert.equal(accepted.codeRequest, null)
    assert.equal(accepted.expires, room.expires)
    assert.deepEqual(await request('code-status', approved, 200), { joined: true })
    await request('request-code', { code, claim: key() }, 410)
    await host('issue-code', scope, 409)
    const member = { room: approved.room, claim: approved.claim }
    await request('heartbeat', { ...member, resume: true }, 200)
    await request('follow', { ...member, sequence: 0 }, 200)
    await request('leave', member, 200)
    await request('code-status', approved, 410)
    const otherCode = (await issue()).code
    const beforeQr = await wait(otherCode, key())
    // QR remains reusable; an old approval cannot displace the QR candidate.
    const qr = { room: room.room, claim: key(), ticket }
    await request('join', qr, 200)
    await host('approve-code', { ...scope, requestId: beforeQr.requestId }, 409)
    await request('code-status', beforeQr, 410)
    await request('heartbeat', { room: room.room, claim: qr.claim }, 200)
    await request('leave', { room: room.room, claim: qr.claim }, 200)
    const stale = await wait((await issue()).code, key())
    const replacement = await host('replace', scope)
    await request('code-status', stale, 410)
    await host('approve-code', { ...scope, requestId: stale.requestId }, 409)
    const finalCode = (await host('issue-code', { session, revision: replacement.revision })).code
    const last = await wait(finalCode, key())
    await host('end', { session })
    await request('code-status', last, 410)
    await request('request-code', { code: finalCode, claim: key() }, 410)
    console.log('V3 typed join: signed approval, isolation, retry, decline, cancel, QR race, replacement and end passed.')
  }
  // The host's published pin is immutable for this room, including a
  // second start, invite replacement, controller reattachment and follow.
  const catalogue = JSON.parse(await readFile('src/alarms/alarmConfig.json', 'utf8'))
  const priorities = Object.fromEntries(Object.entries(catalogue.monitor).map(([k, alarm]) => [k, alarm.bannerPriority]))
  const pin = { product: 'anaesth', schemaVersion: 1, revision: 6,
    limits: { ...edumonAlarmLimits.defaults, heartRateLow: 48 }, priorities: { ...priorities, spo2Low: 10 } }
  for (const bad of [
    { ...pin, product: 'icu' }, { ...pin, revision: 0 }, { ...pin, schemaVersion: 2 },
    { ...pin, priorities: { ...priorities, spo2Low: 11 } }, { ...pin, priorities: { ...priorities, bisLow: 1 } },
    { ...pin, limits: { ...pin.limits, heartRateLow: 140 } }, { ...pin, other: 'not a setting' },
  ]) await host('start', { alarmDefaults: bad }, 400)
  const profiles = factoryDisplay().anaesth
  profiles.instructor.bis = true
  profiles.candidate.temperature = true
  const displayDefaults = { product: 'anaesth', schemaVersion: 1, revision: 12, profiles }
  for (const invalid of [{ ...displayDefaults, product: 'icu' }, { ...displayDefaults, revision: 0 },
    { ...displayDefaults, profiles: { ...profiles, candidate: { ...profiles.candidate, bis: 1 } } }])
    await host('start', { displayDefaults: invalid }, 400)
  const lesson = await host('start', { alarmDefaults: pin, displayDefaults })
  const attached = await host('attach', { session: lesson.session })
  assert.deepEqual(attached.displayDefaults, { revision: 12, profile: profiles.instructor })
  assert.deepEqual(attached.alarmDefaults, pin)
  assert.deepEqual(attached.alarmLimits.values, pin.limits)
  const replaced = await host('replace', { session: lesson.session, revision: lesson.revision })
  const guest = { room: lesson.room, claim: key() }
  await request('join', { ...guest, ticket: replaced.ticket }, 200)
  const pinnedFollow = { ...guest, sequence: 0, alarmLimits: { revision: 0 } }
  await request('follow', { ...pinnedFollow, alarmDefaults: pin }, 400)
  const pinnedPublish = { room: lesson.room, session: lesson.session, writer: attached.writer, sequence: 1, snapshot: settings }
  await request('publish', { ...pinnedPublish, alarmDefaults: pin }, 400)
  await request('publish', { ...pinnedPublish, alarmLimits: { revision: 1, values: { ...pin.limits, heartRateLow: 42 } } }, 200)
  const shared = await request('follow', pinnedFollow, 200)
  assert.deepEqual(shared.displayDefaults, { revision: 12, profile: profiles.candidate })
  await request('follow', { ...pinnedFollow, displayDefaults }, 400)
  await request('publish', { ...pinnedPublish, displayDefaults }, 400)
  assert.deepEqual(shared.alarmDefaults, pin)
  assert.equal(shared.alarmLimits.values.heartRateLow, 42)
  await host('start', { alarmDefaults: { ...pin, revision: 7 } })
  const resumedPin = await host('attach', { session: lesson.session })
  assert.deepEqual(resumedPin.displayDefaults, attached.displayDefaults)
  assert.deepEqual(resumedPin.alarmDefaults, pin)
  assert.equal(resumedPin.alarmLimits.values.heartRateLow, 42)
  await host('end', { session: lesson.session })
  const nextLesson = await host('start')
  assert.equal(nextLesson.room, lesson.room)
  const fresh = await host('attach', { session: nextLesson.session })
  assert.equal(fresh.alarmDefaults, undefined)
  assert.equal(fresh.alarmLimits, undefined)
  await host('end', { session: nextLesson.session })
  console.log('V3 room: validated pinned defaults, independent live edits, reattachment and new-session isolation passed.')
  await testInterventions(request, host, settings)
  // The actual monitor sends clock data alongside other exchanges. A direct
  // room test cannot detect rejection or loss at the public Worker gateway.
  const opened = await host('start')
  const claim = key()
  await request('join', { room: opened.room, claim, ticket: opened.ticket }, 200)
  const { writer } = await host('attach', { session: opened.session })
  const monitorData = {
    room: opened.room, sequence: 1, interventions: { v: 2, catalogue: key(), after: 0 },
    nibp: { revision: 0 }, tof: true, alarmLimits: { revision: 0, values },
  }
  const instructor = { ...monitorData, session: opened.session, writer }
  const candidate = { ...monitorData, claim, sequence: 0, clockRevision: 0 }
  const clock = { elapsedMs: 18000, speed: 1, paused: false, generation: 0, revision: 1 }
  const ramp = { from: { ...settings.patient, heartRate: 70 }, start: 13, duration: 10 }
  const activeRamp = { ...settings, transition: 10, ramp }
  const firstPublish = await request('publish', { ...instructor, snapshot: activeRamp, clock }, 200)
  assert.equal(firstPublish.clockRevision, 1)
  const firstFollow = await request('follow', candidate, 200)
  assert.equal(firstFollow.online, true)
  assert.deepEqual(firstFollow.snapshot, activeRamp)
  assert.equal(firstFollow.clock.revision, 1)
  assert.ok(firstFollow.clock.elapsedMs >= 18000)
  assert.equal(firstFollow.interventions.head, 0)
  assert.ok(firstFollow.nibp && firstFollow.tof && firstFollow.alarmLimits)
  assert.equal((await request('publish', instructor, 200)).clockRequested, true)
  const pausedClock = { ...clock, paused: true, elapsedMs: 22000, revision: 2 }
  await request('publish', { ...instructor, sequence: 2, snapshot: { ...activeRamp, paused: true }, clock: pausedClock }, 200)
  const reconnect = await request('follow', candidate, 200)
  assert.deepEqual(reconnect.clock, pausedClock)
  assert.equal(reconnect.snapshot.paused, true)
  assert.equal((await request('follow', { ...candidate, sequence: 2, clockRevision: 2 }, 200)).clock, undefined)
  assert.deepEqual(reconnect.snapshot.ramp, ramp)
  await request('follow', { ...candidate, snapshot: activeRamp }, 400)
  for (const invalid of [{ start: -1 }, { duration: 0 }, { duration: 7 }, { from: { heartRate: 70 } },
    { from: { ...ramp.from, extra: 0 } }, { extra: 1 }]) {
    await request('publish', { ...instructor, sequence: 3, snapshot: { ...activeRamp, ramp: { ...ramp, ...invalid } } }, 400)
  }
  const track = { path: 'heartRate', from: 70, duration: 2.5 }
  const scenarioRamp = { start: 13, tracks: [track] }
  for (const invalid of [{ start: -1 }, { extra: 1 }, { tracks: [] }, { tracks: [track, track] },
    ...[{ path: 'rhythm' }, { path: 'constructor.prototype' }, { path: '__proto__.polluted' },
      { path: 'respiratory.fio2' }, { duration: 0 }, { from: null }, { target: 120 }]
      .map(change => ({ tracks: [{ ...track, ...change }] }))]) {
    await request('publish', { ...instructor, sequence: 3,
      snapshot: { ...settings, scenarioRamp: { ...scenarioRamp, ...invalid } } }, 400)
  }
  await request('publish', { ...instructor, sequence: 3, snapshot: { ...activeRamp, scenarioRamp } }, 400)
  await request('follow', { ...candidate, clock }, 400)
  await request('publish', { ...instructor, sequence: 2, clockRevision: 2 }, 400)
  await request('publish', { ...instructor, sequence: 2, writer: claim, clock }, 410)
  await request('publish', { ...instructor, sequence: 2, clock: { ...clock, elapsedMs: -1 } }, 400)
  await request('follow', { ...candidate, clockRevision: -1 }, 400)
  await request('heartbeat', { room: opened.room, claim, clockRevision: 0 }, 400)
  const reattached = await host('attach', { session: opened.session })
  assert.deepEqual(reattached.snapshot.ramp, ramp)
  const restoredHost = { ...instructor, writer: reattached.writer, sequence: reattached.sequence }
  const attachedReply = await request('publish', restoredHost, 200)
  const target = (await request('publish', { ...restoredHost, candidateDisplay: true }, 200)).candidateDisplay
  const beforeReset = { scope: target.scope, generation: target.generation, revision: 1, changes: { 'monitor-bis': true } }
  await request('publish', { ...restoredHost, candidateDisplay: beforeReset }, 200)
  assert.equal((await request('follow', candidate, 200)).candidateDisplay.commands['monitor-bis'].enabled, true)
  const transitionReset = crypto.randomUUID()
  const restarted = await request('publish', { ...restoredHost,
    candidateDisplay: beforeReset,
    interventions: { ...instructor.interventions, scope: attachedReply.interventions.scope, reset: transitionReset },
  }, 200)
  assert.equal(restarted.interventions.reset, transitionReset)
  assert.equal(restarted.candidateDisplay.generation, 1)
  assert.equal(restarted.candidateDisplay.revision, 0)
  assert.equal((await request('follow', candidate, 200)).candidateDisplay, undefined)
  assert.equal((await request('publish', { ...restoredHost, candidateDisplay: beforeReset }, 200)).candidateDisplay.revision, 0)
  assert.equal((await host('attach', { session: opened.session })).snapshot.ramp, undefined)
  await host('end', { session: opened.session })
  console.log('Anaesth V3 gateway: live clock, pause, recovery and writer authority with full monitor data passed.')
} finally {
  await mf.dispose()
}

// Test lease and session expiration without waiting or touching production.
{
  const originalNow = Date.now
  let time = originalNow()
  Date.now = () => time
  try {
    const makeState = () => {
      const entries = new Map()
      return {
        id: key(), blockConcurrencyWhile: fn => fn(), storage: {
          get: async k => entries.get(k), put: async (k, v) => entries.set(k, v),
          delete: async k => entries.delete(k), setAlarm: async () => {}, deleteAlarm: async () => {},
        },
      }
    }
    const directory = makeState()
    const address = key()
    const reserve = () => codeDirectory(directory, 'reserve-code', { room: address })
    assert.equal((await reserve()).status, 200)
    assert.equal((await reserve()).status, 409)
    const lookup = async () => (await (await codeDirectory(directory, 'lookup-code', {})).json()).room
    assert.equal(await lookup(), address)
    const limiter = makeState()
    const attempt = async () => (await codeDirectory(limiter, 'limit-code', {})).status
    for (let i = 0; i < 15; i++) assert.equal(await attempt(), 200)
    assert.equal(await attempt(), 429)
    time += 60_000
    assert.equal(await attempt(), 200)
    time += codeLifetime - 60_000
    assert.equal(await lookup(), undefined)
    await new SessionV3Room(directory).alarm()
    assert.equal(await directory.storage.get('directory'), undefined)

    const room = new SessionV3Room(makeState())
    const call = (action, body) => room.fetch(new Request(origin + '/' + action, { method: 'POST', body: JSON.stringify(body) }))
    const { session, revision } = await (await call('start', {})).json()
    const code = 'ABCDEF'
    const issue = () => call('issue-code', { session, revision, code, until: time + codeLifetime })
    const ask = claim => call('request-code', { code, claim })
    const approve = requestId => call('approve-code', { session, revision, requestId })
    await issue()
    const first = await (await ask(key())).json()
    time += requestLifetime
    const claim = key()
    const second = await (await ask(claim)).json()
    assert.equal((await approve(first.requestId)).status, 409)
    assert.equal((await approve(second.requestId)).status, 200)
    time += codeLifetime
    assert.equal((await issue()).status, 409, 'a sleeping tablet still owns the slot')
    assert.equal((await call('heartbeat', { claim, resume: true })).status, 200)
    assert.equal((await call('leave', { claim })).status, 200)
    await issue()
    time += codeLifetime - 100
    const pending = await (await ask(key())).json()
    time += 100
    assert.equal((await approve(pending.requestId)).status, 409)
    assert.equal((await ask(key())).status, 410)
  } finally { Date.now = originalNow }
  console.log('V3 code lifetime, reservation collision, throttling, request expiry and suspended claim passed.')
}
let stored
const storage = {
  get: async () => stored, put: async (_, value) => { stored = value },
  delete: async () => { stored = null }, setAlarm: async () => {}, deleteAlarm: async () => {},
}
const local = new SessionV3Room({ id: key(), storage, blockConcurrencyWhile: fn => fn() })
const call = (action, body) => local.fetch(new Request(origin + '/' + action, { method: 'POST', body: JSON.stringify(body) }))
const opened = await (await call('start', {})).json()
const claim = key()
await call('join', { claim, ticket: opened.ticket })
const owner = await (await call('attach', { session: opened.session })).json()
const snapshot = { patient: { heartRate: 80, rhythm: 'sinus', systolicPressure: 120, diastolicPressure: 80, peripheralPerfusion: 1, spo2: 99 }, speed: 1, paused: true, transition: 0 }
await call('publish', { session: opened.session, writer: owner.writer, sequence: 1, snapshot: { ...snapshot, paused: false } })
const offlineEdit = { claim, base: 1, sequence: 1, change: { setting: 'peep', value: 5 } }
assert.equal((await (await call('follow', offlineEdit)).json()).pending, true)
stored.controller.until = Date.now() - 1
assert.equal((await (await call('follow', offlineEdit)).json()).pending, false)
assert.equal(stored.candidate.change, undefined)
assert.deepEqual(await (await call('follow', { claim })).json(), { online: false, sequence: 1 })
stored.candidate.until = Date.now() - 1
assert.equal((await call('heartbeat', { claim })).status, 410)
assert.equal(stored.candidate, null)
assert.equal((await call('follow', { claim, sequence: 0 })).status, 200)
assert.equal(stored.candidate.change, undefined)
stored.candidate.until = Date.now() - 1
const replacementClaim = key()
await call('join', { claim: replacementClaim, ticket: opened.ticket })
assert.equal((await call('follow', { claim, sequence: 0 })).status, 410)
assert.equal((await call('join', { claim, ticket: opened.ticket })).status, 410, 'a late retry must not replace the new candidate')
assert.equal((await call('heartbeat', { claim: replacementClaim })).status, 200)
stored.candidate.until = Date.now() - 1
assert.equal((await call('heartbeat', { claim, resume: true })).status, 410)
assert.equal((await call('heartbeat', { claim: replacementClaim, resume: true })).status, 200, 'a suspended lobby should resume its own lease')
stored.candidate.until = Date.now() - 1
assert.equal((await call('leave', { claim: replacementClaim })).status, 200)
assert.equal((await call('follow', { claim: replacementClaim, sequence: 0 })).status, 410)
assert.equal((await call('heartbeat', { claim: replacementClaim, resume: true })).status, 410)
assert.equal((await call('join', { claim, ticket: opened.ticket })).status, 410)
stored.expires = Date.now() - 1
await local.alarm()
assert.equal(stored, null)
assert.equal((await call('join', { claim, ticket: opened.ticket })).status, 410)
console.log('V3 instructor verification, single candidate, replacement, expiry and disconnect checks passed.')

// Never evict a displaced digest to make room for a retry. Only a new
// invitation resets this bound, and it also invalidates the previous ticket.
{
  const room = await (await call('start', {})).json()
  const current = { claim: key(), ticket: room.ticket }
  await call('join', current)
  stored.displacedClaims = Array.from({ length: 256 }, key)
  assert.equal((await call('join', { claim: key(), ticket: room.ticket })).status, 429)
  assert.equal((await call('join', current)).status, 200)
  const replaced = await (await call('replace', { session: room.session, revision: room.revision })).json()
  assert.equal(stored.displacedClaims, undefined)
  assert.equal((await call('join', current)).status, 410)
  assert.equal((await call('join', { claim: key(), ticket: replaced.ticket })).status, 200)
  await call('end', { session: room.session })
}

// Exercise the browser's real invitation and request helpers with a tab-local store.
const client = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/teaching/session/sessionLog.ts'
    export * from './src/edumon/alarmLimitLog.ts'
    export * from './src/edumon/simulationSettingsLog.ts'
    export * from './src/session-management/tof.ts'
    export * from './src/session-management/simulationRoom.ts'
    export * from './src/session-management/useAnaesthConnection.ts'
    export * from './src/session-management/interventionChannel.ts'` },
  define: { setTimeout: 'globalThis.schedulePoll', clearTimeout: 'globalThis.cancelPoll' },
  bundle: true, write: false, format: 'esm', platform: 'browser', jsx: 'automatic', loader: { '.css': 'empty' },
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
let sent
globalThis.fetch = async (url, options) => {
  sent = { url, options }
  return Response.json({ joined: true })
}
globalThis.location.assign = url => { globalThis.location.href = new URL(url, origin).href }
globalThis.location.replace = globalThis.location.assign
await browser.joinInvitation(guest, new AbortController().signal)
assert.deepEqual(JSON.parse(sent.options.body), guest)
assert.equal(sent.url, '/api/session-v3/join')
assert.equal(browser.readCandidate().ticket, undefined)
assert.equal(location.search, '?simulation=candidate')
assert.equal(location.href.includes(guest.claim), false)
assert.deepEqual(browser.monitorLink(), { role: 'candidate', room: guest.room, claim: guest.claim })
browser.openMonitor(opened)
assert.equal(location.search, '?simulation=instructor')
assert.equal(location.href.includes(opened.session), false)
assert.deepEqual(browser.monitorLink(), { role: 'instructor', room: opened.room, session: opened.session })
browser.saveCandidate(null)
assert.equal(browser.readCandidate(), null)
assert.equal(sent.url, '/api/session-v3/join')
assert.equal(sent.options.headers.authorization, undefined)
assert.equal(sent.options.cache, 'no-store')
await browser.roomRequest('start', {}, true)
assert.equal(sent.options.headers.authorization, 'Bearer mock-instructor')
assert.equal(sent.options.body, '{}')
globalThis.location.href = new URL(browser.candidatePath, origin).href
assert.equal(location.href, origin + '/?sessionMode=simulation&join=1')
globalThis.fetch = async (url, options) => {
  sent = { url, options }
  return Response.json({ room: opened.room, requestId: '0123ABCD' })
}
const awaitingApproval = await browser.requestCode('K7M4PX')
assert.equal(sent.url, '/api/session-v3/request-code')
assert.equal(sent.options.headers.authorization, undefined)
assert.deepEqual(JSON.parse(sent.options.body), { code: 'K7M4PX', claim: awaitingApproval.claim })
assert.deepEqual(browser.readCandidate(), awaitingApproval)
assert.ok(!JSON.stringify([...tab]).includes('K7M4PX'))
assert.throws(() => browser.openMonitor(awaitingApproval), /Join first/)
location.pathname = '/edumon/ana'
location.search = '?simulation=candidate'
assert.equal(browser.monitorLink(), null)
const admitted = { room: awaitingApproval.room, claim: awaitingApproval.claim }
browser.openMonitor(admitted, true)
assert.deepEqual(browser.monitorLink(), { role: 'candidate', ...admitted })
assert.deepEqual(browser.readCandidate(), admitted)
browser.saveCandidate(null)
console.log('V3 browser invitation, tab recovery and request isolation checks passed.')

// Exercise the actual Anaesth routes, not a stand-in candidate panel.
const controls = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    import { createElement } from 'react'
    import { renderToStaticMarkup } from 'react-dom/server'
    import { EdumonApp } from './src/edumon/EdumonApp.tsx'
    import { EdumonVentilatorControl } from './src/edumon/EdumonVentilatorControl.tsx'
    import { initialLinkedBis, candidateMonitor } from './src/session-management/candidateMonitor.ts'
    import { EdumonWorkspacePanel } from './src/edumon/EdumonWorkspacePanel.tsx'
    import { edumonAnaTeachingHost } from './src/teaching/hosts/edumon.ts'
    import { DEFAULT_MONITOR_STATE } from './src/edumon/types.ts'
    import { FALLBACK_ANA_ACTIONS } from './src/edumon/EdumonActionsPanel.tsx'
    import { createEdumonRespiratoryRuntime, resolvedMonitorRespiratorySettings } from './src/edumon/respiratoryPhysiology.ts'
    import { capnogramSourceValue } from './src/edumon/EdumonCapnographySurface.tsx'
    import { activateAction, clearActionRuntime, getActionRuntimeLog, isActionToggleRunning, setActionIntensity,
      deactivateAction, setActionRuntimeSimulationTime } from './src/edusim/actions/ActionRuntime.ts'
    import { setInstructorMonitorDisplay, isInstructorMonitorDisplayEnabled } from './src/edumon/monitorDisplayActions.ts'
    export const monitorTools = { initialLinkedBis, candidateMonitor, FALLBACK_ANA_ACTIONS, activateAction, clearActionRuntime,
      isActionToggleRunning, setInstructorMonitorDisplay, isInstructorMonitorDisplayEnabled, getActionRuntimeLog }
    export const heartRatePanel = (heartRate, target) => renderToStaticMarkup(createElement(EdumonWorkspacePanel, {
      patientState: { ...DEFAULT_MONITOR_STATE, heartRate },
      patientTargets: { value: { ...DEFAULT_MONITOR_STATE, heartRate: target }, set() {} },
      simulation: { role: 'instructor', ready: true, send() {}, reset() {} },
      onPatientStateChange() {}, transitionSeconds: 30, onTransitionSecondsChange() {},
      teachingHost: edumonAnaTeachingHost, meanPressure: 80,
    }))
    export const bronchospasm = (patientState, duration, level, stop) => {
      const action = FALLBACK_ANA_ACTIONS.find(d => d.id === 'bronchospasm')
      if (level != null) {
        if (isActionToggleRunning(action.id)) setActionIntensity(action.id, level)
        else activateAction(action, 0, level)
      }
      setActionRuntimeSimulationTime(duration)
      if (stop) deactivateAction(action.id)
      const runtime = createEdumonRespiratoryRuntime(patientState, duration)
      const respiratory = resolvedMonitorRespiratorySettings(patientState)
      const trace = capnogramSourceValue(true, 0.6,
        { ...respiratory, expiratoryResistanceCmH2OLs: runtime.expiratoryResistanceCmH2OLs }, 40)
      const panel = render(patientState, true)
      return { trace, pressure: Number(panel.split('Peak Press</span><strong>')[1].split('</strong>')[0]) }
    }
    export const workspace = () => renderToStaticMarkup(createElement(EdumonApp))
    export const render = (patientState, linkedSimulation = false) => renderToStaticMarkup(createElement(EdumonVentilatorControl, {
      linkedSimulation, patientState, onPatientStateChange() {}, onVentilatorInput() {},
    }))
  ` },
  format: 'esm', bundle: true, write: false, platform: 'node', define: { 'import.meta.env': '{}' }, jsx: 'automatic', loader: { '.css': 'empty', '.webp': 'dataurl', '.png': 'dataurl' },
  banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(${JSON.stringify(import.meta.url)})` },
})
globalThis.window = { location, history, sessionStorage, localStorage: { getItem: () => null, setItem() {} } }
const { render, workspace, heartRatePanel, bronchospasm, monitorTools } = await import('data:text/javascript;base64,' + Buffer.from(controls.outputFiles[0].contents).toString('base64'))
location.search = ''
const standalone = workspace()
browser.openMonitor(opened)
const instructor = workspace()
browser.openMonitor({ room: guest.room, claim: guest.claim })
const candidate = workspace()
for (const screen of [standalone, instructor]) {
  assert.match(screen, />ACTIONS<.*>PATIENT<.*>PHYSIO<.*>TEACHING</)
  assert.match(screen, /Awake.*Asleep.*Paediatric/)
}
assert.match(candidate, /role="tab" aria-selected="true"[^>]*>ACTIONS</)
assert.equal(candidate.match(/role="tab"/g)?.length, 1)
assert.doesNotMatch(candidate, /aria-label="Patient profiles"|>PATIENT<|>PHYSIO<|>TEACHING</)
for (const screen of [standalone, instructor, candidate]) {
  assert.match(screen, />Display<.*>Controls</)
  assert.match(screen, /Drugs.*Events/)
  assert.equal(screen.match(/aria-label="Ventilation mode"/g)?.length, 1)
  assert.doesNotMatch(screen, /simulation-monitor-only|candidate-ventilator-panel|candidate-ventilator-strip/)
  for (const control of ['freeze-button', 'teaching-laser-console-button', 'metrics-alarm-limits', 'edumon-ventilator-mode']) {
    const tag = screen.match(new RegExp('<(?:button|label)[^>]*' + control + '[^>]*>'))?.[0]
    assert.ok(tag, control)
    assert.doesNotMatch(tag, /disabled/)
  }
}
assert.match(instructor, /Lobby/)
assert.match(candidate, /Lobby/)
for (const screen of [standalone, instructor, candidate]) {
  const speed = screen.match(/<select[^>]*aria-label="Simulation speed"[^>]*>/)?.[0]
  assert.ok(speed)
  assert.equal(speed.includes('disabled'), screen === candidate)
  const pause = screen.match(/<button[^>]*top-simulation-pause[^>]*>/)?.[0]
  assert.ok(pause)
  assert.equal(pause.includes('disabled'), screen === candidate, 'only the V3 candidate follows pause')
  if (screen === candidate) assert.match(pause, /aria-label="Simulation paused by instructor"/)
}
// The main clock and auxiliary measurements must keep running during a
// linked freeze. Only the displayed samples, trend points and scale are held.
const [appSource, capnoSource, bisSource] = await Promise.all(
  ['EdumonApp', 'EdumonCapnographySurface', 'EdumonBisTrend'].map(name => readFile('src/edumon/' + name + '.tsx', 'utf8')))
assert.match(appSource, /const freezeClock = !link && frozen/)
assert.match(appSource, /const samples = frozenSamples \?\? liveSamples/)
assert.match(appSource, /<LinkedWaveformFreeze.Provider value=\{link \? frozen : null\}>/)
assert.match(capnoSource, /if \(!linked && waveformIsFrozen\(\)\)/)
assert.match(capnoSource, /<CapnographyCanvas samples=\{frame.samples\} etCo2=\{frame.etCo2\}/)
assert.match(bisSource, /return paused \|\| \(!linked && Boolean\(findVisibleHost\('\.edumon-freeze-indicator'\)\)\)/)
assert.match(bisSource, /<BisTrendCanvas key=\{bisResetEpoch\} points=\{visiblePoints\}/)
// The instructor target stays fixed even as the measured value moves.
for (const hr of [80, 65, 50]) {
  const panel = heartRatePanel(hr, 50)
  assert.match(panel, /Heart rate <b>50<\/b>.*?min="30" max="220" step="1" value="50"/)
}
assert.match(heartRatePanel(65, 90), /Heart rate <b>90<\/b>.*?min="30" max="220" step="1" value="90"/)
delete globalThis.window
const patient = { respiratory: { fio2: 0.45, peepCmH2O: 8 } }
const buttons = render(patient)
assert.equal(buttons.match(/<button/g)?.length, 2)
assert.match(buttons, /FiO₂.*45.*%.*PEEP.*8.*cmH₂O/)
assert.match(buttons, /Ventilation mode.*Manual.*VC-AC.*PSV.*SIMV-PC/)
assert.doesNotMatch(buttons, /disabled|Heart rate/)
for (const [mode, labels] of [['VC-AC', ['RR', 'VT', 'I:E', 'Flow', 'Plateau']], ['PSV', ['PS', 'ETS']], ['SIMV-PC', ['SIMV RR', 'I:E', 'Pinsp', 'PS', 'ETS', 'Sync']], ['VG-PC', ['RR', 'VT target', 'I:E', 'Pmax']]]) {
  const panel = render({ respiratory: { ...patient.respiratory, ventilatorMode: mode } })
  assert.equal(panel.match(/<button/g)?.length, labels.length + 2)
  for (const label of labels) assert.ok(panel.includes('>' + label + '<'), mode + ' missing ' + label)
}
console.log('Anaesth instructor and standalone tabs, candidate Actions-only workspace and shared controls passed.')

const { initialLinkedBis, candidateMonitor, FALLBACK_ANA_ACTIONS: defs, activateAction, clearActionRuntime, isActionToggleRunning,
  setInstructorMonitorDisplay, isInstructorMonitorDisplayEnabled, getActionRuntimeLog } = monitorTools
const vc = { ...snapshot.patient, respiratory: { ventilatorMode: 'VC-AC', ventilatorSetTidalVolumeMl: 500,
  ventilatorInspiratoryFlowLMin: 30, peepCmH2O: 5 } }
const pc = { ...vc, respiratory: { ...vc.respiratory, ventilatorMode: 'PC-AC' } }
const normal = bronchospasm(vc, 0)
const pressureControl = bronchospasm(pc, 0).pressure
const low = bronchospasm(vc, 10, 0.65)
const high = bronchospasm(vc, 12, 1.35)
assert.ok(normal.pressure < low.pressure && low.pressure < high.pressure)
assert.ok(normal.trace > low.trace && low.trace > high.trace)
assert.equal(bronchospasm(pc, 12).pressure, pressureControl)
assert.equal(bronchospasm({ ...vc, respiratory: { ...vc.respiratory, ventilatorMode: 'VG-PC',
  ventilatorVolumeGuaranteePressureLimitCmH2O: 20 } }, 12).pressure, 20)
assert.equal(bronchospasm(vc, 12, null, true).pressure, high.pressure)
const recovery = bronchospasm(vc, 32)
assert.ok(normal.pressure < recovery.pressure && recovery.pressure < high.pressure)
assert.deepEqual(bronchospasm(vc, 58), normal)
clearActionRuntime()

// A verified checkpoint seeds only recovery, never a setting or an action.
const bisRoom = { controller: {}, candidate: {} }
const bisHello = { v: 2, catalogue: key(), after: 0 }
const bisScope = exchange(bisRoom, bisHello, 'instructor').scope
const bisState = { position: 0, at: 20, effects: [], toggles: [], counter: 0, selections: [], grants: [], bisIndex: 43.6 }
const bisRequest = { ...bisHello, scope: bisScope, checkpoint: bisState }
assert.ok(validExchange(bisRequest, true))
assert.equal(validExchange(bisRequest, false), false)
for (const bisIndex of [101, -1, null, '43', NaN]) {
  assert.equal(validExchange({ ...bisRequest, checkpoint: { ...bisState, bisIndex } }, true), false)
}
exchange(bisRoom, bisRequest, 'instructor')
const bisRecovery = exchange(bisRoom, bisHello, 'candidate')
assert.equal(bisRecovery.checkpoint.bisIndex, 43.6)
assert.deepEqual(initialLinkedBis(3, undefined, bisRecovery.checkpoint.bisIndex), { index: 43.6, displayed: 44 })
assert.deepEqual(initialLinkedBis(3, { index: 100, displayed: 100 }, 100), { index: 50, displayed: 50 })
assert.deepEqual(initialLinkedBis(5), { index: 100, displayed: 100 })
exchange(bisRoom, { ...bisHello, scope: bisScope, reset: crypto.randomUUID() }, 'instructor')
assert.equal(exchange(bisRoom, bisHello, 'candidate').checkpoint.bisIndex, undefined)

const instructorDisplay = candidateMonitor(guest.room, 0, 'instructor')
instructorDisplay.saveBis({ index: 51.5, displayed: 54 })
assert.deepEqual(candidateMonitor(guest.room, 0, 'instructor').initialBis, { index: 51.5, displayed: 54 })
assert.equal(candidateMonitor(guest.room, 1, 'instructor').initialBis, undefined)
assert.equal(candidateMonitor(guest.room, 0).initialBis, undefined)

// A candidate refresh restores only its local displays and last BIS sample.
const display = candidateMonitor(guest.room, 0)
const stopDisplay = display.attach(defs)
activateAction(defs.find(d => d.id === 'monitor-bis'))
setInstructorMonitorDisplay('monitor-capnography', true)
display.saveBis({ index: 43.6, displayed: 45 })
stopDisplay()
clearActionRuntime()
setInstructorMonitorDisplay('monitor-capnography', false)
const beforeRefresh = getActionRuntimeLog()
const refresh = candidateMonitor(guest.room, 0)
assert.deepEqual(refresh.initialBis, { index: 43.6, displayed: 45 })
const stopRefresh = refresh.attach(defs)
assert.equal(isActionToggleRunning('monitor-bis'), true)
assert.equal(isInstructorMonitorDisplayEnabled('monitor-capnography'), true)
assert.deepEqual(getActionRuntimeLog(), beforeRefresh)
assert.equal(candidateMonitor(guest.room, 1).initialBis, undefined)
assert.equal(candidateMonitor(key(), 0).initialBis, undefined)
setInstructorMonitorDisplay('monitor-capnography', false)
activateAction(defs.find(d => d.id === 'monitor-bis'))
stopRefresh()
const hidden = candidateMonitor(guest.room, 0).attach(defs)
assert.equal(isActionToggleRunning('monitor-bis'), false)
assert.equal(isInstructorMonitorDisplayEnabled('monitor-capnography'), false)
hidden()
// Refresh the instructor in the same tab, not by replaying the monitor events.
const displayIds = ['monitor-inv-bp', 'monitor-bis', 'monitor-temp']
const capnography = 'monitor-capnography'
const attachInstructor = (generation = 0) => candidateMonitor(guest.room, generation, 'instructor').attach(defs)
const clearDisplays = () => {
  clearActionRuntime()
  setInstructorMonitorDisplay(capnography, false)
}
const expectDisplays = (enabled) => {
  for (const id of displayIds) assert.equal(isActionToggleRunning(id), enabled.includes(id), id)
  assert.equal(isInstructorMonitorDisplayEnabled(capnography), enabled.includes(capnography), capnography)
}
const detachInstructor = attachInstructor()
for (const id of displayIds) activateAction(defs.find(d => d.id === id))
setInstructorMonitorDisplay(capnography, true)
detachInstructor()
clearDisplays()
const logBeforeRestore = getActionRuntimeLog()
const detachRestored = attachInstructor()
expectDisplays([...displayIds, capnography])
assert.deepEqual(getActionRuntimeLog(), logBeforeRestore)
activateAction(defs.find(d => d.id === 'monitor-temp'))
setInstructorMonitorDisplay(capnography, false)
detachRestored()
clearDisplays()
const detachMixed = attachInstructor()
expectDisplays(['monitor-inv-bp', 'monitor-bis'])
detachMixed()
clearDisplays()
const detachCandidate = candidateMonitor(guest.room, 0).attach(defs)
expectDisplays([])
detachCandidate()
const detachReset = attachInstructor(1)
expectDisplays([])
detachReset()
console.log('V3 HR targets, airway obstruction feedback and local display recovery checks passed.')

// Exercise the actual connection loops against the room, including a lost
// acknowledgement, an interrupted link and a late candidate reconnect.
const timers = new Map()
let id = 0
globalThis.schedulePoll = fn => { timers.set(++id, fn); return id }
globalThis.cancelPoll = id => timers.delete(id)
async function tick() {
  const [id, fn] = timers.entries().next().value
  timers.delete(id)
  await fn()
}
const activeRoom = await (await call('start', {})).json()
const activeClaim = key()
await call('join', { claim: activeClaim, ticket: activeRoom.ticket })
let lose = ''
globalThis.fetch = async (url, opts) => {
  const action = url.split('/').pop()
  const response = await call(action, JSON.parse(opts.body))
  if (lose === action) {
    lose = ''
    throw new TypeError('Connection lost after request')
  }
  return response
}
function monitor(link, settings, adapter, sampleNibp, alarmLimits, timing) {
  const screen = {
    settings, sampleNibp, alarmLimits, timing, applications: 0,
    applyAlarmLimits(next) { screen.alarmLimits = next },
    apply(next) { screen.settings = next; screen.applications++ },
    pause() { screen.settings = { ...screen.settings, paused: true } },
  }
  Object.assign(screen, browser.connectAnaesth(link, () => screen, status => { screen.status = status }, adapter))
  return screen
}
const ownerLink = { role: 'instructor', session: activeRoom.session, room: activeRoom.room }
const guestLink = { role: 'candidate', claim: activeClaim, room: activeRoom.room }
const teacher = monitor(ownerLink, { ...snapshot, paused: false })
let learner = monitor(guestLink, snapshot)
await tick()
await tick()
assert.equal(learner.settings.paused, false)
teacher.settings = { ...snapshot, patient: { ...snapshot.patient, heartRate: 95 } }
lose = 'publish'
await tick()
assert.equal(teacher.status.ready, false)
await tick()
assert.equal(learner.settings.patient.heartRate, 95)
assert.equal(learner.settings.paused, true)
teacher.settings = { ...teacher.settings, paused: false, speed: 2 }
await tick()
assert.equal(stored.sequence, 2)
await tick()
assert.equal(learner.applications, 2)
await tick()
await tick()
assert.equal(learner.settings.speed, 2)
assert.equal(learner.settings.paused, false)
lose = 'follow'
await tick()
await tick()
assert.equal(learner.settings.paused, true)
await tick()
await tick()
assert.equal(learner.settings.paused, false)
teacher.disconnect()
stored.controller.until = Date.now() - 1
await tick()
assert.equal(learner.settings.paused, true)
const restored = monitor(ownerLink, snapshot)
await tick()
await tick()
assert.equal(restored.settings.patient.heartRate, 95)
await tick()
await tick()
await tick()
assert.equal(learner.settings.paused, false)
assert.equal(stored.sequence, 4)
async function cycle() { await tick(); await tick() }
restored.requestSetting({ setting: 'fio2', value: 70 })
assert.equal(restored.status.requested, undefined)
// Simulate dragging the original slider. Its onChange runs before the
// learner's next poll, including when the UI has already updated locally.
learner.requestSetting({ setting: 'fio2', value: 40 })
learner.requestSetting({ setting: 'fio2', value: 42 })
learner.requestSetting({ setting: 'fio2', value: 45 })
await cycle()
assert.equal(stored.snapshot.patient.respiratory?.fio2, undefined)
assert.equal(learner.settings.patient.respiratory?.fio2, undefined)
assert.deepEqual(stored.candidate.change, { setting: 'fio2', value: 45 })
await cycle()
assert.equal(restored.settings.patient.respiratory.fio2, 0.45)
assert.equal(learner.settings.patient.respiratory?.fio2, undefined)
lose = 'publish'
await cycle()
assert.equal(learner.settings.patient.respiratory.fio2, 0.45)
assert.match(learner.status.message, /applied/)
await cycle()
assert.equal(stored.sequence, 5)
assert.equal(restored.status.ready, true)
learner.requestSetting({ setting: 'peep', value: 8 })
await cycle()
await cycle()
await cycle()
assert.equal(stored.sequence, 6)
assert.equal(learner.settings.patient.respiratory.peepCmH2O, 8)
assert.deepEqual(learner.settings, restored.settings)
assert.equal(learner.settings.patient.heartRate, 95)
assert.equal(learner.settings.speed, 2)
assert.equal(learner.settings.paused, false)
// A newer instructor edit wins even after the guest's request was queued.
learner.requestSetting({ setting: 'fio2', value: 65 })
await cycle()
restored.settings = { ...restored.settings, patient: { ...restored.settings.patient, heartRate: 84 } }
await cycle()
assert.equal(learner.status.requested, undefined)
assert.match(learner.status.message, /try again/i)
assert.equal(learner.settings.patient.heartRate, 84)
assert.equal(learner.settings.patient.respiratory.fio2, 0.45)
assert.equal(stored.candidate.change, undefined)
assert.equal(stored.sequence, 7)
// The real instructor must apply a mode change before its settings become writable.
async function requestVentilator(change) {
  const prior = learner.settings
  learner.requestSetting(change)
  assert.deepEqual(learner.status.requested, change)
  await cycle()
  assert.deepEqual(learner.settings, prior)
  await cycle()
  assert.deepEqual(learner.settings, prior)
  assert.equal(settingValue(restored.settings, change.setting), change.value)
  await cycle()
  assert.deepEqual(learner.settings, restored.settings)
  assert.match(learner.status.message, /applied/)
  assert.equal(learner.status.requested, undefined)
}
// Exercise the mode-specific allowlist and boundaries without changing the engine.
const modes = ['MANUAL', 'VC-AC', 'PC-AC', 'PSV', 'SIMV-VC', 'SIMV-PC', 'VG-PC']
const mandatory = ['VC-AC', 'PC-AC', 'SIMV-VC', 'SIMV-PC', 'VG-PC']
const volume = ['VC-AC', 'SIMV-VC']
const support = ['PSV', 'SIMV-VC', 'SIMV-PC']
for (const ventilatorMode of modes) {
  const view = { patient: { respiratory: { ventilatorMode } } }
  assert.ok(validSetting({ setting: 'mode', value: ventilatorMode }, view))
  for (const [setting, min, max, step, allowed] of [
    ['fiSevo', 0, 8, 0.1, modes],
    ['fio2', 21, 100, 1, modes], ['peep', 0, 20, 1, modes],
    ['rate', 5, 40, 1, mandatory], ['tidalVolume', 250, 800, 10, [...volume, 'VG-PC']],
    ['ieRatio', 0.5, 8, 0.1, mandatory], ['inspiratoryFlow', 10, 140, 1, volume],
    ['plateauPercent', 0, 20, 1, volume], ['pressureControl', 5, 30, 1, ['PC-AC', 'SIMV-PC']],
    ['volumeGuaranteePressureLimit', 20, 60, 1, ['VG-PC']], ['pressureSupport', 0, 25, 1, support],
    ['terminationSensitivity', 5, 80, 5, support], ['simvSyncWindowPercent', 5, 75, 5, ['SIMV-VC', 'SIMV-PC']],
  ]) {
    for (const value of [min, max, min + step])
      assert.equal(validSetting({ setting, value }, view), allowed.includes(ventilatorMode), setting + ' ' + ventilatorMode)
    for (const value of [min - step, max + step, min + step / 2])
      assert.equal(validSetting({ setting, value }, view), false, setting + ' ' + value)
  }
}
await requestVentilator({ setting: 'mode', value: 'VC-AC' })
for (const change of [
  { setting: 'tidalVolume', value: 551 }, { setting: 'rate', value: 41 },
  { setting: 'ieRatio', value: 2.25 }, { setting: 'ieRatio', value: 8.1 },
  { setting: 'pressureControl', value: 20 }, { setting: 'terminationSensitivity', value: 25 },
  { setting: 'mode', value: ['PSV'] }, { setting: 'speed', value: 1 },
  { setting: 'constructor', value: 1 },
]) {
  assert.equal(validSetting(change, restored.settings), false)
  learner.requestSetting(change)
  assert.equal(learner.status.requested, undefined)
  assert.equal((await call('follow', { claim: activeClaim, base: stored.sequence, sequence: stored.sequence, change })).status, 400)
}
await requestVentilator({ setting: 'tidalVolume', value: 550 })
await requestVentilator({ setting: 'ieRatio', value: 2.5 })
await requestVentilator({ setting: 'rate', value: 16 })
assert.equal(settingValue(learner.settings, 'ieRatio'), 2.5)
await requestVentilator({ setting: 'mode', value: 'PSV' })
await requestVentilator({ setting: 'pressureSupport', value: 15 })
// The slider stays active while a prior proposal is in flight.
learner.requestSetting({ setting: 'pressureSupport', value: 16 })
await cycle()
learner.requestSetting({ setting: 'pressureSupport', value: 17 })
learner.requestSetting({ setting: 'pressureSupport', value: 18 })
await cycle()
await cycle()
await cycle()
await cycle()
await cycle()
assert.equal(learner.settings.patient.respiratory.ventilatorPressureSupportCmH2O, 18)
assert.deepEqual(learner.settings, restored.settings)
assert.equal(learner.settings.patient.heartRate, 84)
assert.equal(learner.settings.patient.respiratory.fio2, 0.45)
assert.equal(learner.settings.patient.respiratory.peepCmH2O, 8)
assert.equal(learner.settings.speed, 2)
assert.equal(learner.settings.paused, false)
// FiSevo alone is writable, in tenths of a percent, independently of ventilation.
for (const value of ['2.3', null, NaN, Infinity, -0.1, 8.1, 2.35])
  assert.equal(validSetting({ setting: 'fiSevo', value }, restored.settings), false)
assert.equal(validSetting({ setting: 'fiSevo', value: 2, depth: 4 }, restored.settings), false)
const beforeSevo = restored.settings
const sevo = value => ({ setting: 'fiSevo', value })
await requestVentilator(sevo(2.3))
assert.deepEqual(restored.settings, { ...beforeSevo, patient: withFiSevo(beforeSevo.patient, 2.3) })
assert.ok(isFiSevoOnlyChange(beforeSevo.patient, restored.settings.patient))
assert.ok(!isFiSevoOnlyChange(beforeSevo.patient, { ...restored.settings.patient, heartRate: 90 }))
learner.requestSetting(sevo(3.2))
await cycle()
learner.requestSetting(sevo(3.3))
learner.requestSetting(sevo(3.4))
assert.equal(learner.status.pendingFiSevo, 3.4)
await cycle()
lose = 'publish'
await cycle()
assert.equal(settingValue(learner.settings, 'fiSevo'), 3.2)
assert.equal(learner.status.pendingFiSevo, 3.4)
await cycle()
await cycle()
await cycle()
assert.equal(learner.status.pendingFiSevo, undefined)
assert.equal(settingValue(learner.settings, 'fiSevo'), 3.4)
assert.deepEqual(learner.settings, restored.settings)
learner.requestSetting(sevo(4))
await cycle()
restored.settings = { ...restored.settings, patient: withFiSevo(restored.settings.patient, 1.5) }
await cycle()
assert.equal(learner.status.pendingFiSevo, undefined)
assert.equal(settingValue(learner.settings, 'fiSevo'), 1.5)
learner.disconnect()
learner = monitor(guestLink, snapshot)
await cycle()
assert.deepEqual(learner.settings, restored.settings)
await call('replace', { session: activeRoom.session, revision: activeRoom.revision })
await tick()
await tick()
assert.equal(learner.status.ended, true)
assert.equal(learner.settings.paused, true)
restored.disconnect()
assert.equal(timers.size, 0)
console.log('Anaesth two-way settings, instructor priority, retry, pause, recovery and fencing checks passed.')

await call('end', { session: activeRoom.session })
// Use the real poll loops and tab-local monitor store. Only the candidate
// applies commands, and a new command for one display cannot replay another.
{
  const room = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: room.ticket })
  const host = { role: 'instructor', session: room.session, room: room.room }
  const guest = { role: 'candidate', claim, room: room.room }
  let instructor = monitor(host, snapshot)
  let follower = monitor(guest, snapshot)
  let local = candidateMonitor(room.room, 0)
  let detach = local.attach(defs)
  const apply = () => local.applyDisplay(follower.status.candidateDisplay)
  const all = [...displayIds, capnography]
  await cycle()
  await cycle()
  assert.equal(instructor.status.candidateDisplay.revision, 0)
  follower.setCandidateDisplay('monitor-bis', true)
  await cycle()
  assert.equal(stored.candidateDisplay.revision, 0)
  const revision = stored.sequence
  for (const id of all) instructor.setCandidateDisplay(id, true)
  lose = 'publish'
  await cycle()
  assert.equal(stored.candidateDisplay.revision, 1)
  assert.equal(stored.sequence, revision)
  assert.deepEqual(stored.snapshot, snapshot)
  assert.equal(stored.interventions, undefined)
  expectDisplays([])
  candidateMonitor(room.room, 0, 'instructor').applyDisplay(follower.status.candidateDisplay)
  expectDisplays([])
  apply()
  expectDisplays(all)
  const log = getActionRuntimeLog()
  await cycle()
  assert.equal(instructor.status.candidateDisplay.revision, 1)
  apply()
  assert.deepEqual(getActionRuntimeLog(), log)
  activateAction(defs.find(d => d.id === 'monitor-inv-bp'))
  setInstructorMonitorDisplay(capnography, false)
  expectDisplays(['monitor-bis', 'monitor-temp'])
  instructor.setCandidateDisplay('monitor-bis', false)
  await cycle()
  apply()
  expectDisplays(['monitor-temp'])
  detach()
  clearDisplays()
  follower.disconnect()
  follower = monitor(guest, snapshot)
  local = candidateMonitor(room.room, 0)
  detach = local.attach(defs)
  await cycle()
  apply()
  expectDisplays(['monitor-temp'])
  // A repeated Show is a new intent even if the last command was also Show.
  instructor.setCandidateDisplay('monitor-inv-bp', true)
  instructor.setCandidateDisplay(capnography, true)
  await cycle()
  apply()
  expectDisplays(['monitor-inv-bp', 'monitor-temp', capnography])
  instructor.disconnect()
  instructor = monitor(host, snapshot)
  await cycle()
  await cycle()
  assert.equal(instructor.status.candidateDisplay.revision, 3)
  instructor.setCandidateDisplay('monitor-temp', false)
  instructor.setCandidateDisplay('monitor-inv-bp', false)
  instructor.setCandidateDisplay(capnography, false)
  await cycle()
  await tick() // After reattachment the candidate polls before the instructor.
  assert.equal(follower.status.candidateDisplay.revision, 4)
  apply()
  expectDisplays([])
  detach()
  instructor.disconnect()
  follower.disconnect()
  assert.equal(timers.size, 0)
  await call('end', { session: room.session })
}
console.log('V3 candidate displays: one-way commands, lost reply, local overrides, repeat requests and refresh passed.')
// A frozen tab may resume with a fulfilled request and a delayed timer. Neither
// is evidence that the instructor is still present or the old settings are current.
{
  const room = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: room.ticket })
  const { writer } = await (await call('attach', { session: room.session })).json()
  await call('publish', { session: room.session, writer, sequence: 1, snapshot: { ...snapshot, paused: false } })
  const fetch = globalThis.fetch
  const now = Date.now
  let time = now()
  Date.now = () => time
  globalThis.window = new EventTarget()
  globalThis.document = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
  const follows = []
  // Wait for the actual response, not a fixed number of event-loop turns.
  // The room's asynchronous claim check may finish after those turns.
  const held = Promise.withResolvers()
  const resume = Promise.withResolvers()
  let pending, deadline
  globalThis.fetch = async (url, opts) => {
    follows.push(JSON.parse(opts.body))
    const response = await fetch(url, opts)
    if (follows.length === 2) {
      held.resolve()
      await resume.promise
    }
    return response
  }
  const screen = monitor({ role: 'candidate', room: room.room, claim }, snapshot)
  try {
    await tick()
    assert.equal(screen.status.ready, true)
    window.dispatchEvent(new Event('pageshow'))
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(screen.status.ready, true)
    pending = tick()
    await Promise.race([
      held.promise,
      pending.then(() => assert.fail('second follow completed without holding its response')),
      new Promise((_, reject) => {
        deadline = setTimeout(() => reject(new Error('Timed out waiting for the second follow response')), 5000)
      }),
    ])
    clearTimeout(deadline)
    time += 46000
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    window.dispatchEvent(new Event('online'))
    resume.resolve()
    await pending
    assert.equal(screen.status.ready, false, 'a pre-suspension response cannot mark the candidate connected')
    assert.equal(screen.settings.paused, true)
    assert.equal(timers.size, 1)
    const restored = await (await call('attach', { session: room.session })).json()
    await call('publish', { session: room.session, writer: restored.writer, sequence: restored.sequence })
    await tick()
    assert.equal(follows[2].sequence, 0)
    assert.equal(follows[2].claim, claim)
    assert.equal(screen.status.ready, true)
    assert.equal(screen.settings.paused, false)
    screen.requestSetting({ setting: 'peep', value: 5 })
    time += 9000
    await tick()
    assert.equal(follows[3].sequence, 0)
    assert.equal(follows[3].change, undefined)
    document.visibilityState = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(screen.status.ready, false)
    await tick()
    assert.equal(follows[4].sequence, 0)
    await call('end', { session: room.session })
    window.dispatchEvent(new Event('online'))
    await tick()
    assert.equal(screen.status.ended, true)
    window.dispatchEvent(new Event('online'))
    assert.equal(timers.size, 0)
  } finally {
    clearTimeout(deadline)
    resume.resolve()
    await pending?.catch(() => {}) // Drain a late reply without masking the original failure.
    screen.disconnect()
    window.dispatchEvent(new Event('online'))
    delete globalThis.window
    delete globalThis.document
    Date.now = now
    globalThis.fetch = fetch
  }
  assert.equal(timers.size, 0)
}
console.log('V3 suspension: stale reply, wake, missed lease, authoritative resync and terminal cleanup passed.')
// Run the actual client loops with different tab preferences and a live room.
{
  const started = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: started.ticket })
  const host = { role: 'instructor', room: started.room, session: started.session }
  const guest = { role: 'candidate', room: started.room, claim }
  const defaults = edumonAlarmLimits.defaults
  const initial = { ...defaults, heartRateLow: 42, spo2Low: 95 }
  const connect = (link, limits) => {
    const screen = monitor(link, { ...snapshot, paused: false }, undefined, undefined, limits)
    if (link.role === 'instructor') screen.onPublished = browser.logPublishedSettings
    return screen
  }
  const edit = (device, changes) => {
    const before = device.alarmLimits
    device.alarmLimits = { ...device.alarmLimits, ...changes }
    device.changeAlarmLimits(device.alarmLimits)
    for (const [key, to] of Object.entries(changes)) {
      device.completeAlarmLimit({ key, from: before[key], to, simulationTime: 42.5 })
    }
  }
  const entries = link => {
    browser.configureSessionLogRuntime({ productId: 'anaesth', sessionId: null, role: 'standalone', localRun: browser.alarmLogRun(link) })
    return browser.fetchStandaloneSessionLogEntries('anaesth')
  }
  let primary = connect(host, initial)
  let follower = connect(guest, defaults)
  await cycle()
  assert.deepEqual(follower.alarmLimits, initial)
  assert.deepEqual(entries(host), [])
  assert.deepEqual(entries(guest), [])
  edit(primary, { heartRateHigh: 140 })
  lose = 'publish'
  await cycle()
  await cycle()
  assert.equal(follower.alarmLimits.heartRateHigh, 140)
  assert.equal(stored.alarmLimits.revision, 2)
  edit(follower, { mapLow: 66, mapHigh: 125 })
  lose = 'follow'
  await cycle()
  await cycle()
  await cycle()
  assert.equal(primary.alarmLimits.mapLow, 66)
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  assert.equal(stored.alarmLimits.revision, 3)
  assert.deepEqual(entries(host).map(row => [row.actor_role, row.details.parameter, row.details.to]),
    [['instructor', 'heart-rate', 140], ['candidate', 'map', 66], ['candidate', 'map', 125]])
  assert.deepEqual(entries(guest).map(row => row.details), entries(host).map(row => row.details))
  const applications = [primary.applications, follower.applications]
  // Two simultaneous edits to the same pair must preserve the instructor's.
  edit(follower, { spo2Low: 88 })
  await cycle()
  edit(primary, { spo2Low: 93 })
  await cycle()
  assert.equal(follower.alarmLimits.spo2Low, 93)
  assert.deepEqual(entries(host).filter(row => row.details.parameter === 'spo2').map(row => row.actor_role), ['instructor'])
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  assert.deepEqual([primary.applications, follower.applications], applications)
  assert.equal(stored.sequence, 1)
  entries(host)
  follower.requestSetting({ setting: 'peep', value: 7 })
  await cycle()
  edit(primary, { heartRateLow: 55 })
  await cycle()
  assert.deepEqual(stored.candidate.change, { setting: 'peep', value: 7 })
  await cycle()
  assert.equal(follower.settings.patient.respiratory.peepCmH2O, 7)
  // Same starting revision; publish reaches the room before follow.
  edit(primary, { systolicHigh: 190 })
  edit(follower, { diastolicLow: 55 })
  await cycle()
  await cycle()
  await cycle()
  assert.equal(primary.alarmLimits.systolicHigh, 190)
  assert.equal(primary.alarmLimits.diastolicLow, 55)
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  assert.equal(stored.alarmLimits.revision, 7)
  // Opposite ends of the same pair conflict. The unrelated edit survives.
  edit(primary, { systolicLow: 85 })
  edit(follower, { systolicHigh: 175, diastolicHigh: 105 })
  await cycle()
  await cycle()
  await cycle()
  assert.equal(primary.alarmLimits.systolicLow, 85)
  assert.equal(primary.alarmLimits.systolicHigh, 190)
  assert.equal(primary.alarmLimits.diastolicHigh, 105)
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  assert.equal(stored.alarmLimits.revision, 9)
  // A concurrent edit of the same respiratory pair loses, but an independent RR edit survives.
  edit(primary, { etco2Low: 32 })
  edit(follower, { etco2High: 55, respiratoryRateLow: 9 })
  await cycle()
  await cycle()
  await cycle()
  assert.deepEqual(primary.alarmLimits, { ...follower.alarmLimits, etco2Low: 32, etco2High: 50, respiratoryRateLow: 9 })
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  edit(follower, { etco2High: 54 })
  await cycle()
  await cycle()
  await cycle()
  assert.equal(primary.alarmLimits.etco2High, 54)
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  // The instructor wins the whole decimal pair, but the unrelated RR proposal survives.
  edit(primary, { temperatureLow: 35.6 })
  edit(follower, { temperatureHigh: 38.3, respiratoryRateHigh: 29 })
  await cycle()
  await cycle()
  await cycle()
  assert.equal(primary.alarmLimits.temperatureLow, 35.6)
  assert.equal(primary.alarmLimits.temperatureHigh, 38)
  assert.equal(primary.alarmLimits.respiratoryRateHigh, 29)
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  edit(follower, { temperatureHigh: 38.2 })
  await cycle()
  await cycle()
  await cycle()
  assert.equal(primary.alarmLimits.temperatureHigh, 38.2)
  assert.deepEqual(follower.alarmLimits, primary.alarmLimits)
  const expected = primary.alarmLimits
  const revision = stored.alarmLimits.revision
  const hostLog = entries(host)
  const settingsLog = hostLog.filter(row => row.category === 'settings')
  assert.equal(settingsLog.length, 1)
  assert.equal(settingsLog[0].actor_role, 'candidate')
  assert.deepEqual(settingsLog[0].details.changes, [{ path: 'patient.respiratory.peepCmH2O', from: 0, to: 7 }])
  const logged = hostLog.filter(row => row.category === 'alarm')
  assert.deepEqual(entries(guest).map(row => row.details), logged.map(row => row.details))
  assert.ok(logged.every(row => row.simulation_time_seconds === 42.5))
  assert.deepEqual(logged.map(row => row.details.to), [140, 66, 125, 93, 55, 190, 55, 85, 105, 32, 9, 54, 35.6, 29, 38.2])
  assert.equal(stored.alarmLimitLog.entries.length, logged.length)
  primary.disconnect()
  follower.disconnect()
  primary = connect(host, defaults)
  follower = connect(guest, defaults)
  await cycle()
  await cycle()
  await cycle()
  assert.deepEqual(primary.alarmLimits, expected)
  assert.deepEqual(follower.alarmLimits, expected)
  assert.equal(stored.alarmLimits.revision, revision)
  assert.deepEqual(entries(host), hostLog)
  assert.deepEqual(entries(guest).map(row => row.details), logged.map(row => row.details))
  primary.disconnect()
  follower.disconnect()
  assert.equal(timers.size, 0)
  await call('end', { session: started.session })
  // The same instructor starts a different session in the same Durable Object.
  const next = await (await call('start', {})).json()
  assert.equal(next.room, started.room)
  const nextClaim = key()
  await call('join', { claim: nextClaim, ticket: next.ticket })
  primary = connect({ ...host, session: next.session }, defaults)
  follower = connect({ ...guest, claim: nextClaim }, defaults)
  await cycle()
  assert.deepEqual(entries(host), [])
  assert.deepEqual(entries(guest), [])
  edit(primary, { heartRateHigh: 135 })
  await cycle()
  assert.deepEqual(entries(host).map(row => row.details.to), [135])
  assert.deepEqual(entries(guest).map(row => row.details.to), [135])
  primary.disconnect()
  follower.disconnect()
  await call('end', { session: next.session })
}
console.log('V3 alarm limits: validation, bidirectional edits, priority, retry, independent settings and recovery passed.')
// TOF is a one-way observation, not an instruction to run the engine again.
{
  const started = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: started.ticket })
  const host = { role: 'instructor', room: started.room, session: started.session }
  const guest = { role: 'candidate', room: started.room, claim }
  let primary = monitor(host, { ...snapshot, paused: false })
  let follower = monitor(guest, snapshot)
  const poll = async (count = 4) => { for (let i = 0; i < count; i++) await tick() }
  await poll()
  const own = { count: 2, ratio: 0 }
  const observed = { count: 4, ratio: 0.785 }
  primary.startTof()(own)
  await poll()
  assert.equal(follower.status.tof.reading, undefined)
  assert.equal(primary.status.tof.highlightUntil, undefined)
  assert.equal(stored.tof.revision, 0)
  const finish = follower.startTof()
  await poll()
  const cue = primary.status.tof.highlightUntil
  assert.ok(cue > performance.now() && cue <= performance.now() + 2000)
  assert.deepEqual(primary.status.tof.reading, own)
  assert.equal(follower.status.tof.highlightUntil, undefined)
  lose = 'follow'
  finish(observed)
  await poll(8)
  assert.deepEqual(follower.status.tof.reading, observed)
  assert.deepEqual(primary.status.tof.reading, observed)
  assert.equal(primary.status.tof.highlightUntil, cue)
  assert.equal(stored.tof.revision, 1)
  assert.equal(stored.sequence, 1)
  primary.disconnect()
  follower.disconnect()
  primary = monitor(host, snapshot)
  follower = monitor(guest, snapshot)
  await poll(6)
  assert.deepEqual(primary.status.tof.reading, observed)
  assert.deepEqual(follower.status.tof.reading, observed)
  assert.equal(primary.status.tof.highlightUntil, undefined)
  primary.startTof()(own)
  primary.disconnect()
  primary = monitor(host, snapshot)
  await poll(6)
  assert.deepEqual(primary.status.tof.reading, own)
  assert.deepEqual(follower.status.tof.reading, observed)
  assert.equal(primary.status.tof.highlightUntil, undefined)
  assert.equal(stored.tof.revision, 1)
  primary.disconnect()
  follower.disconnect()
  assert.equal(timers.size, 0)
  await call('end', { session: started.session })
}
{
  const room = {}
  const press = { scope: exchangeTof(room, true, 0, false).scope, revision: 1 }
  const reading = { count: 0, ratio: 0 }
  const host = browser.createTofChannel('instructor')
  host.receive(exchangeTof(room, undefined, 0, true))
  exchangeTof(room, press, 1, false)
  exchangeTof(room, press, 2, false)
  assert.equal(room.tof.startedAt, 1)
  exchangeTof(room, { ...press, reading }, 1801, false)
  exchangeTof(room, { ...press, reading: { count: 3, ratio: 0 } }, 1802, false)
  host.receive(exchangeTof(room, undefined, 1803, true))
  assert.deepEqual(host.state.reading, reading)
  const newCase = browser.createTofChannel('instructor')
  newCase.receive(exchangeTof({}, true, 1804, true))
  assert.equal(newCase.state.reading, undefined)
  const late = host.start()
  room.interventions = { generation: 1 }
  exchangeTof(room, { ...press, reading }, 1900, false)
  host.receive(exchangeTof(room, undefined, 1901, true))
  late(reading)
  assert.equal(host.state.reading, undefined)
  assert.equal(host.state.highlightUntil, undefined)
  assert.equal(room.tof.revision, 0)
  const standalone = browser.tofStorage('standalone')
  standalone.save(reading)
  assert.deepEqual(browser.tofStorage('standalone').load().reading, reading)
  standalone.clear()
  assert.equal(standalone.load(), undefined)
}
console.log('V3 TOF: candidate-only relay, highlight, retry, private readings, refresh and reset passed.')
// Use the browser poll loops and room, without waiting for wall-clock intervals.
const realNow = Date.now
let clock = realNow()
Date.now = () => clock
try {
  const started = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: started.ticket })
  const host = { role: 'instructor', room: started.room, session: started.session }
  const guest = { role: 'candidate', room: started.room, claim }
  const sampled = []
  const take = index => {
    sampled.push(index)
    return { systolic: 120 + 3 * index, diastolic: 75, mean: 90 + index }
  }
  let primary = monitor(host, { ...snapshot, paused: false }, undefined, take)
  let follower = monitor(guest, snapshot)
  const poll = async (count = 1) => {
    for (let i = 0; i < count; i++) await tick()
  }
  await poll(2)
  follower.requestNibp('2m')
  // The host publishes the sample on tick 5; the follower receives it on tick 6.
  await poll(6)
  assert.deepEqual(sampled, [0])
  assert.deepEqual(primary.status.nibp.active, follower.status.nibp.active)
  assert.equal(primary.status.nibp.active.startedAt, clock)
  assert.equal(follower.status.nibp.reading, undefined)
  // Reattaching mid-inflation must not take another sample or reset the start.
  clock += 3000
  primary.disconnect()
  primary = monitor(host, snapshot, undefined, take)
  await poll(4)
  assert.equal(primary.status.nibp.active.startedAt, clock - 3000)
  assert.deepEqual(sampled, [0])
  clock += 5000
  await poll(2)
  assert.deepEqual(primary.status.nibp.reading, follower.status.nibp.reading)
  assert.equal(primary.status.nibp.reading.mean, 90)
  assert.equal(follower.status.nibp.nextAt, clock + 120000)
  follower.disconnect()
  follower = monitor(guest, snapshot)
  await poll(2)
  assert.equal(follower.status.nibp.nextAt, clock + 120000)
  assert.deepEqual(follower.status.nibp.reading, primary.status.nibp.reading)
  // Speed and pause must reach both displays even without a cuff revision.
  const due = follower.status.nibp.nextAt
  primary.settings = { ...primary.settings, speed: 2 }
  await poll(2)
  assert.equal(follower.status.nibp.rate, 2)
  clock += 5000
  primary.settings = { ...primary.settings, paused: true }
  await poll(2)
  assert.equal(follower.settings.paused, true)
  assert.equal(follower.status.nibp.rate, 0)
  assert.equal(due - follower.status.nibp.cycleTime, 110000)
  clock += 5000
  primary.settings = { ...primary.settings, paused: false }
  await poll(2)
  assert.equal(follower.settings.paused, false)
  assert.equal(follower.status.nibp.rate, 2)
  assert.equal(due - follower.status.nibp.cycleTime, 110000)
  // Keep the normal lease alive and exercise the exact automatic deadline.
  for (let i = 0; i < 11; i++) {
    clock += 5000
    await poll(2)
  }
  await poll(4)
  assert.deepEqual(sampled, [0, 1])
  assert.equal(primary.status.nibp.cycle, 2)
  assert.deepEqual(follower.status.nibp.active, primary.status.nibp.active)
  follower.requestNibp('off')
  await poll(2)
  clock += 8000
  await poll(2)
  assert.equal(primary.status.nibp.nextAt, undefined)
  assert.equal(follower.status.nibp.reading.mean, 91)
  // A lost response and simultaneous STAT requests still produce one cuff.
  primary.requestNibp('stat')
  follower.requestNibp('stat')
  lose = 'publish'
  await poll(6)
  assert.deepEqual(sampled, [0, 1, 2])
  assert.equal(follower.status.nibp.cycle, 3)
  assert.deepEqual(follower.status.nibp.active, primary.status.nibp.active)
  assert.equal(stored.sequence, 5) // instructor reattachment and three clock updates
  primary.disconnect()
  follower.disconnect()
  assert.equal(timers.size, 0)
  await call('end', { session: started.session })
} finally {
  Date.now = realNow
}
for (const [interval, delay] of [['2m', 120000], ['3m', 180000], ['5m', 300000]]) {
  const room = {}
  const first = exchangeNibp(room, { revision: 0, command: interval }, 0)
  const start = { revision: first.revision, sample: { systolic: 120, diastolic: 75, mean: 90 } }
  const active = exchangeNibp(room, start, 1)
  assert.equal(exchangeNibp(room, start, 2).cycle, 1)
  assert.equal(exchangeNibp(room, { revision: active.revision }, 8000).reading, undefined)
  const done = exchangeNibp(room, { revision: active.revision }, 8001)
  assert.equal(done.nextAt, 8001 + delay)
  assert.equal(exchangeNibp(room, { revision: done.revision }, done.nextAt - 1).requested, false)
  assert.equal(exchangeNibp(room, { revision: done.revision }, done.nextAt).requested, true)
  room.interventions = { generation: 1 }
  const reset = exchangeNibp(room, start, done.nextAt + 1)
  assert.equal(reset.interval, 'off')
  assert.equal(reset.cycle, 0)
  assert.equal(reset.reading, undefined)
  assert.equal(reset.active, undefined)
}
// A manual reading never re-arms the automatic interval, even if the
// original deadline falls during the manual cuff.
for (const remaining of [60000, 3000]) {
  const room = { snapshot: { speed: 1, paused: false } }
  const sample = { systolic: 120, diastolic: 75, mean: 90 }
  const at = (wall, request = {}) => exchangeNibp(room, { revision: room.nibp?.revision ?? 0, ...request }, wall)
  at(0, { command: '2m', sample })
  const due = at(8000).nextAt
  const start = due - remaining
  const extra = at(start, { command: 'stat', sample })
  assert.equal(extra.interval, '2m')
  assert.equal(extra.nextAt, due)
  assert.equal(extra.cycle, 2)
  assert.equal(at(start + 1000, { command: 'stat', sample }).cycle, 2)
  const during = at(start + 7000)
  assert.equal(during.nextAt, due)
  assert.equal(during.requested, false)
  const done = at(start + 8000)
  assert.equal(done.reading.cycle, 2)
  assert.equal(done.requested, remaining < 8000)
  if (remaining > 8000) {
    assert.equal(done.nextAt, due)
    assert.equal(at(due - 1).requested, false)
    assert.equal(at(due).requested, true)
  }
  const resumed = at(Math.max(due, start + 8000), { sample })
  assert.equal(resumed.cycle, 3)
  assert.equal(resumed.nextAt, undefined)
  assert.equal(at(resumed.now + 8000).nextAt, resumed.now + 128000)
}
console.log('V3 NIBP: role permissions, speed, pause, STAT, retry, cycling and recovery passed.')
await testInterventionClients({ browser, monitor, tick, call, snapshot: { ...snapshot, paused: false }, key, loseReply: action => { lose = action } })
await testRestrictedEventRecovery({ monitor, cycle, call, snapshot: { ...snapshot, paused: false }, key, defs, loseReply: action => { lose = action } })
assert.equal(timers.size, 0)
await testInterventionStorage(snapshot)

// Real poll loops, including a lost follower response and a fresh instructor
// page. Advancing wall time must not itself write a new patient revision.
{
  const started = await (await call('start', {})).json()
  const claim = key()
  await call('join', { claim, ticket: started.ticket })
  const host = { role: 'instructor', room: started.room, session: started.session }
  const guest = { role: 'candidate', room: started.room, claim }
  let now = Date.now()
  const originalNow = Date.now
  Date.now = () => now
  const screen = (link, elapsed) => {
    const timing = { read: () => elapsed, restore: at => { elapsed = at }, follower: createSessionClock(() => now) }
    return monitor(link, { ...snapshot, paused: false, speed: 2 }, undefined, undefined, undefined, timing)
  }
  try {
    let primary = screen(host, 15)
    const learner = screen(guest, 8)
    await cycle()
    assert.equal(learner.timing.read(), 15)
    assert.equal(stored.clock.revision, 1)
    await cycle()
    await cycle() // Service the initial join request on the next instructor publish.
    const before = stored.clock.revision
    for (let i = 0; i < 3; i++) {
      now += 1000
      primary.timing.restore(15 + (i + 1) * 2)
      await cycle()
    }
    assert.equal(stored.clock.revision, before)
    lose = 'follow'
    await cycle()
    assert.equal(learner.settings.paused, true)
    const held = learner.timing.follower.lessonTime()
    for (let i = 0; i < 10; i++) {
      // The retry fails before reaching the room, not after delivery.
      primary.timing.restore(23 + i * 2)
      now += 1000
      await tick()
      if (i < 9) {
        const send = globalThis.fetch
        globalThis.fetch = async () => { throw new TypeError('Network unavailable') }
        try { await tick() } finally { globalThis.fetch = send }
      }
    }
    assert.equal(learner.timing.follower.lessonTime(), held)
    await tick()
    assert.equal(learner.settings.paused, true)
    await cycle() // The room requests a fresh clock on the next instructor exchange.
    await cycle()
    assert.equal(learner.settings.paused, false)
    assert.equal(learner.timing.follower.anchor.elapsedMs, 41000)
    assert.equal(learner.timing.read(), 15)
    assert.equal(stored.sequence, 1)
    primary.settings = { ...primary.settings, paused: true }
    await cycle()
    assert.equal(learner.settings.paused, true)
    assert.equal(learner.timing.follower.lessonTime(), 41000)
    primary.disconnect()
    learner.disconnect()
    now += 9000
    primary = screen(host, 8)
    await tick()
    assert.equal(primary.timing.read(), 41)
    assert.equal(primary.settings.paused, true)
    primary.disconnect()
    assert.equal(timers.size, 0)
    await call('end', { session: started.session })
  } finally { Date.now = originalNow }
  console.log('Anaesth clock: current poll clients, interrupted follow, pause and instructor refresh passed.')
}
