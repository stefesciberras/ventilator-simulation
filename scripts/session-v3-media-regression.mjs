import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'
import { monitor } from './fixtures/anaesth-monitor.mjs'

const bundle = await build({ entryPoints: ['worker/sessionV3Gateway.ts'], write: false, bundle: true, format: 'esm', platform: 'node' })
const { sessionV3Gateway } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'))
const room = 'a'.repeat(64), claim = 'c'.repeat(64)
const origin = 'https://test.invalid'
const upstream = 'https://meigiiqcrvwxcgapzxxi.supabase.co/storage/v1/object/sign/case-media/'
const realFetch = globalThis.fetch
const realNow = Date.now
let now = realNow()
Date.now = () => now
let saved, service, lost = false
const store = {
  storage: {
    get: async () => structuredClone(saved), put: async (_, data) => { saved = structuredClone(data) },
    setAlarm: async () => {}, delete: async () => { saved = undefined }, deleteAlarm: async () => {},
  },
  id: room, blockConcurrencyWhile: fn => fn(),
}
service = new SessionV3Room(store)
const call = (action, input) => service.fetch(new Request('https://room.internal/' + action, {
  method: 'POST', body: JSON.stringify(input),
}))
const mediaFetch = body => sessionV3Gateway(new Request(origin + '/api/session-v3/media', {
  method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
}), { idFromString: id => id, get: () => service })
const { session, ticket } = await (await call('start', {})).json()
assert.equal((await call('join', { ticket, claim })).status, 200)
const rows = ['image', 'video'].map((media_kind, i) => ({
  id: 'item-' + i, instructor_id: 'test', media_kind, mime_type: i ? 'video/webm' : 'image/png',
  storage_path: 'test/item-' + i + '/private.' + (i ? 'webm' : 'png'), size_bytes: 3, environments: ['anaesthesia'],
}))
const signs = [], objects = [], revoked = [], downloads = []
const mediaFixture = {
  rows,
  sign: async (path, ttl) => {
    signs.push([path, ttl])
    return { data: { signedUrl: upstream + path + '?token=private-secret' } }
  },
  createObjectURL: blob => {
    objects.push(blob.type)
    return 'blob:' + origin + '/' + objects.length
  },
  revokeObjectURL: url => revoked.push(url),
}
let invalidFile = false
globalThis.fetch = async (url, opts) => {
  const row = rows.find(item => url === upstream + item.storage_path + '?token=private-secret')
  assert.ok(row)
  assert.equal(opts.redirect, 'error')
  assert.equal(opts.credentials, 'omit')
  downloads.push(row.id)
  return new Response('abc', { headers: { 'content-type': invalidFile ? 'text/html' : row.mime_type, 'content-length': '3',
    'x-private': 'not-for-candidates' } })
}
const remote = {
  room, session, manualPolls: true, mediaFixture, mediaFetch,
  async exchange(action, body, reply) {
    const response = await call(action, body)
    if (response.status === 410) return response
    const result = await response.json()
    assert.equal(response.status, 200, action + ': ' + JSON.stringify(result))
    if (action === 'follow') assert.doesNotMatch(JSON.stringify(result), /private-secret|private\.(webm|png)|item-\d|Private teaching notes/)
    for (const key of Object.keys(reply)) delete reply[key]
    Object.assign(reply, result)
    if (lost && body.scenario?.media === 'acknowledged') {
      lost = false
      throw new Error('Lost acknowledgement')
    }
  },
  scenario: scenario => {
    scenario.supportedModes = ['simulation']
    const [initial, next] = scenario.definition.stages
    const stages = rows.map((row, i) => ({ ...initial, id: row.id, name: row.media_kind, notes: 'Private teaching notes',
      appliedVariableIds: [], triggers: [], content: { kind: 'media', media: {
        title: 'Case ' + i, mediaId: row.id, storagePath: row.storage_path, mediaKind: row.media_kind, mimeType: row.mime_type,
      } },
    }))
    scenario.definition.stages = [...stages, { ...next, triggers: [{ type: 'manual' }] }]
    scenario.definition.branches = [
      { id: 'image', fromStageId: stages[0].id, toStageId: stages[1].id, trigger: { type: 'media-acknowledged' } },
      { id: 'clip', fromStageId: stages[1].id, toStageId: next.id, trigger: { type: 'media-ended' },
        triggers: [{ type: 'media-ended' }, { type: 'media-acknowledged' }], triggerMode: 'all' },
    ]
  },
}
let host = await monitor('instructor', remote)
let candidate = await monitor('candidate', remote)
const poll = async (count = 1) => {
  for (let n = 0; n < count; n++) { await host.poll(); await candidate.poll() }
}
const launch = () => host.act(async () => host.page.dispatchEvent(new host.page.CustomEvent('loppjusim:run-scenario', {
  detail: { definition: host.page.scenarioDefinition, simulationTime: host.page.testElapsed },
})))
const view = selector => candidate.page.document.querySelector(selector)
const cursor = () => {
  const { scope, generation, runId, visit } = saved.scenario
  return { scope, generation, runId, visit }
}
const button = '.shared-scenario-runtime-media button'
await poll(4)
await launch()
await host.wait(10)
await poll(5)
await candidate.wait(10)
assert.equal(saved.scenario?.visit, 1, host.page.document.body.textContent.slice(-300))
assert.ok(view('.shared-scenario-media-modal img'), candidate.page.document.body.textContent.slice(-300))
assert.equal(view('.shared-scenario-runtime-panel, .shared-scenario-runtime-modal'), null)
assert.equal(host.page.document.querySelector(button), null)
assert.deepEqual(objects, ['image/png'])
assert.doesNotMatch(JSON.stringify(saved), /private-secret|private\.png/)
const first = cursor()
const request = { room, claim, scenario: first }
const follow = async scenario => (await call('follow', { claim, scenario })).json()
assert.deepEqual(saved.scenario.view.media, { title: 'Case 0', kind: 'image' })
assert.equal((await mediaFetch({ ...request, claim: 'x'.repeat(64) })).status, 410)
assert.equal((await mediaFetch({ ...request, scenario: { ...first, visit: 2 } })).status, 410)
assert.equal((await mediaFetch({ ...request, scenario: { ...first, generation: 1 } })).status, 410)
assert.equal((await mediaFetch({ ...request, scenario: { ...first, runId: 'stale' } })).status, 410)
assert.equal((await mediaFetch({ ...request, scenario: { ...first, scope: 'different' } })).status, 410)
assert.equal((await mediaFetch({ ...request, url: 'https://test.invalid' })).status, 400)
assert.equal((await call('follow', { claim, scenario: { ...first, media: 'ended', optionId: 'yes' } })).status, 400)
assert.equal((await follow({ ...first, media: 'ended' })).scenario.mediaResponse, undefined)
assert.equal((await follow({ ...first, media: 'acknowledged', visit: 8 })).scenario.mediaResponse, undefined)
assert.equal((await call('publish', { session, scenario: { ...first, revision: 1, mediaUrl: 'https://test.invalid' } })).status, 400)
assert.equal((await call('publish', { session, scenario: { ...first, revision: 1, mediaUrl: upstream + 'test/item-0/a.png?token=ok' } })).status, 410)
assert.equal((await call('publish', { session, scenario: { ...first, revision: 1, view: { ...saved.scenario.view,
  media: { ...saved.scenario.view.media, storagePath: 'private' } } } })).status, 400)
invalidFile = true
assert.equal((await mediaFetch(request)).status, 404)
invalidFile = false
const file = await mediaFetch(request)
assert.equal(file.status, 200)
assert.equal(file.headers.get('x-private'), null)
assert.equal(file.headers.get('cache-control'), 'private, no-store')
assert.equal(await file.text(), 'abc')
assert.ok(view(button).disabled)
await candidate.act(async () => view('img[src^="blob:"]').dispatchEvent(new candidate.page.Event('load')))
assert.equal(view(button).disabled, false)
await host.pause()
await poll(2)
assert.ok(candidate.paused())
assert.ok(view(button).disabled)
assert.equal((await follow({ ...first, media: 'acknowledged' })).scenario.mediaResponse, undefined)
await host.pause()
await poll(2)
assert.equal(candidate.paused(), false)
assert.equal(saved.scenario.visit, 1)
lost = true
await candidate.click(button)
await candidate.poll()
assert.equal(saved.scenario.mediaResponse, 'acknowledged')
assert.equal(saved.scenario.visit, 1)
await poll(7)
await candidate.wait(20)
assert.equal(saved.scenario.visit, 2)
assert.equal(saved.scenario.mediaResponse, undefined)
assert.equal((await mediaFetch(request)).status, 410)
assert.equal((await follow({ ...first, media: 'acknowledged' })).scenario.mediaResponse, undefined)
assert.ok(revoked.includes('blob:' + origin + '/1'))
assert.ok(view('.shared-scenario-media-modal video'))
assert.equal(host.entries().filter(r => r.event_type === 'scenario.stage_committed').length, 2)
assert.equal(host.entries().filter(r => r.details.intent === 'media-acknowledged').length, 1)
console.log('V3 image: scoped delivery, privacy, invalid requests, pause and lost reply passed.')
const second = cursor()
const videoRequest = { room, claim, scenario: second }
const video = () => view('.shared-scenario-media-modal video')
const loadVideo = async () => {
  const clip = video()
  assert.ok(clip)
  Object.defineProperty(clip, 'duration', { value: 10 })
  await candidate.act(async () => {
    clip.dispatchEvent(new candidate.page.Event('loadedmetadata'))
    clip.dispatchEvent(new candidate.page.Event('loadeddata'))
  })
  return clip
}
let clip = await loadVideo()
await candidate.click(button)
await poll(5)
assert.equal(saved.scenario.visit, 2)
assert.equal(saved.scenario.view.mediaAcknowledged, true)
assert.equal(saved.scenario.mediaResponse, undefined)
assert.equal((await follow({ ...second, media: 'acknowledged' })).scenario.mediaResponse, undefined)
assert.equal(view(button), null)
clip.currentTime = 4
await candidate.act(async () => {
  clip.dispatchEvent(new candidate.page.Event('playing'))
  clip.dispatchEvent(new candidate.page.Event('timeupdate'))
})
await host.pause()
await poll(3)
assert.equal(clip.stopped, true)
assert.equal(clip.controls, false)
assert.equal((await follow({ ...second, media: 'ended' })).scenario.mediaResponse, undefined)
const candidateStorage = await candidate.close()
const hostStorage = await host.close()
assert.doesNotMatch(JSON.stringify(candidateStorage), /private-secret|private\.webm|blob:/)
assert.doesNotMatch(JSON.stringify(hostStorage), /private-secret|blob:/)
// Simulate the Worker losing its in-memory grant but keeping the room.
service = new SessionV3Room(store)
host = await monitor('instructor', remote, hostStorage)
candidate = await monitor('candidate', remote, candidateStorage)
await poll(8)
await candidate.wait(10)
clip = await loadVideo()
assert.equal(clip.currentTime, 4)
assert.equal(view(button), null)
assert.equal(candidate.paused(), true)
assert.equal(saved.scenario.visit, 2)
assert.equal(host.entries().filter(r => r.event_type === 'scenario.stage_committed').length, 2)
await host.pause()
await poll(3)
assert.equal(candidate.paused(), false)
assert.equal(clip.controls, true)
assert.equal(saved.scenario.visit, 2)
// An in-memory grant may be renewed without remounting an active video.
const beforeRenewal = objects.length
service = new SessionV3Room(store)
await poll(4)
assert.equal(video(), clip)
assert.equal(objects.length, beforeRenewal)
assert.equal(clip.currentTime, 4)
Object.defineProperty(clip, 'ended', { value: true })
await candidate.act(async () => clip.dispatchEvent(new candidate.page.Event('ended')))
await poll(2)
assert.equal(saved.scenario.visit, 2)
await candidate.act(async () => {
  clip.dispatchEvent(new candidate.page.Event('playing'))
  clip.dispatchEvent(new candidate.page.Event('ended'))
  clip.dispatchEvent(new candidate.page.Event('ended'))
})
await candidate.poll()
assert.equal(saved.scenario.mediaResponse, 'ended')
assert.equal((await follow({ ...second, media: 'ended' })).scenario.mediaResponse, 'ended')
await poll(6)
assert.equal(saved.scenario.visit, 3)
assert.equal(view('.shared-scenario-media-modal'), null)
assert.equal((await mediaFetch(videoRequest)).status, 410)
assert.equal(host.entries().filter(r => r.details.intent === 'media-ended').length, 1)
assert.equal(host.entries().filter(r => r.details.intent === 'media-acknowledged').length, 2)
assert.equal(host.entries().filter(r => r.event_type === 'scenario.media-acknowledged').length, 1)
assert.ok(host.entries().filter(r => r.details.intent?.startsWith('media-')).every(r => r.actor_role === 'candidate'))
assert.equal(host.entries().filter(r => r.event_type === 'scenario.stage_committed').length, 3)
assert.doesNotMatch(JSON.stringify(host.entries()), /private-secret|private\.(webm|png)/)
console.log('V3 video: paused refresh, new grant after eviction, playhead recovery and one completion passed.')
// A failed product check must not sign any file. Retry should look it up
// again, without starting a second stage or leaking storage metadata.
const previousSigns = signs.length
rows[0].environments = ['itu']
await launch()
await host.wait(10)
await poll(5)
assert.equal(saved.scenario.visit, 1)
assert.ok(view('.shared-scenario-media-modal [role=alert]'))
assert.equal(view(button).textContent, 'Retry')
assert.equal((await mediaFetch({ room, claim, scenario: cursor() })).status, 404)
assert.equal(signs.length, previousSigns + 1) // Host's independent preview only.
rows[0].environments = ['anaesthesia']
await candidate.click(button)
await poll(6)
await candidate.wait(10)
assert.ok(view('.shared-scenario-media-modal img'))
assert.equal(saved.scenario.visit, 1)
const fresh = { room, claim, scenario: cursor() }
assert.equal((await mediaFetch(fresh)).status, 200)
assert.equal((await call('join', { claim: 'd'.repeat(64), ticket })).status, 200)
assert.equal((await mediaFetch(fresh)).status, 410)
assert.equal((await mediaFetch({ ...fresh, claim: 'd'.repeat(64) })).status, 410)
assert.equal(saved.scenario, undefined)
const staleSource = view('.shared-scenario-media-modal img').src
await candidate.poll()
await candidate.wait(10)
assert.equal(view('.shared-scenario-media-modal'), null)
assert.ok(revoked.includes(staleSource))
assert.equal(candidate.page.sessionStorage.getItem('loppjusim:scenario:v3:playback:' + room), null)
console.log('V3 access: wrong product, explicit retry, stale and replacement claims passed.')
await candidate.close()
await host.close()
// A waiting code request is not a candidate lease. Keep the QR run above
// and exercise actual admission and media delivery in an independent room.
saved = undefined
service = new SessionV3Room(store)
const pairing = await (await call('start', {})).json()
const scope = { session: pairing.session, revision: pairing.revision }
const code = 'ABC234'
assert.equal((await call('issue-code', { ...scope, code, until: now + 60000 })).status, 200)
const { requestId } = await (await call('request-code', { code, claim })).json()
assert.deepEqual(await (await call('code-status', { claim, requestId })).json(), { waiting: true })
assert.equal((await call('follow', { claim })).status, 410)
assert.equal((await mediaFetch(request)).status, 410)
assert.equal((await call('approve-code', { ...scope, requestId })).status, 200)
assert.deepEqual(await (await call('code-status', { claim, requestId })).json(), { joined: true })
remote.session = pairing.session
host = await monitor('instructor', remote)
candidate = await monitor('candidate', remote)
await poll(4)
await launch()
await host.wait(10)
await poll(5)
await candidate.wait(10)
assert.ok(view('.shared-scenario-media-modal img'))
assert.equal((await mediaFetch({ room, claim, scenario: cursor() })).status, 200)
await candidate.close()
await host.close()
console.log('V3 media: unapproved code request denied, approved tablet received the active image.')
Date.now = realNow
globalThis.fetch = realFetch
