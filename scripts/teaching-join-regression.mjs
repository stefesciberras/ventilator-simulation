import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createElement, useRef, useState, useEffect, useMemo } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let session = null
let signIns = 0
let fail = true
globalThis.testAuth = {
  async getSession() { return { data: { session } } },
  async signInAnonymously() {
    signIns++
    if (fail) return { error: new Error('Try again') }
    session = { user: { id: 'guest' } }
    return { data: { session } }
  },
}
globalThis.testReact = { useRef, useState, useEffect, useMemo }
const { outputFiles } = await build({
  stdin: {
    contents: [
      "export * from './src/session/supabase.ts'",
      "export * from './src/teaching/session/useSharedTeachingSession.ts'",
      "export * from './src/teaching/session/candidatePresence.ts'",
    ].join('\n'),
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'local-only',
    setup(build) {
      build.onResolve({ filter: /^(react|@supabase\/supabase-js)$/ }, ({ path }) => ({ path, namespace: 'stub' }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({
        contents: path === 'react'
          ? 'export const { useRef, useState, useEffect, useMemo, useSyncExternalStore } = globalThis.testReact'
          : 'export const createClient = () => ({ auth: globalThis.testAuth })',
      }))
    },
  }],
})
const { ensureAnonymousSession, useSharedTeachingSession, confirmedMembers, candidatePresence } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

// A failed shared attempt must release the lock for a retry.
await assert.rejects(Promise.all([ensureAnonymousSession(), ensureAnonymousSession()]), /Try again/)
assert.equal(signIns, 1)
fail = false
let joins = 0
let heartbeats = 0
let controller
const row = { id: 'room', session_key: 'ABC123', status: 'active' }
const repository = {
  async joinSession() {
    joins++
    await ensureAnonymousSession()
    return { sessionId: row.id }
  },
  async fetchSession() { return row },
  async touchMember() { heartbeats++ },
  async closeChannel() {},
  subscribeSession() { return {} },
}
globalThis.window = Object.assign(new EventTarget(), {
  setInterval: () => 1, clearInterval() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
})
function Harness() {
  controller = useSharedTeachingSession({ storageNamespace: 'test', repository, getMemberTelemetry: () => ({}) })
  return null
}
renderToStaticMarkup(createElement(Harness))
const joining = controller.joinCandidate('ABC123', '')
const results = await Promise.all([joining, controller.joinCandidate('ABC123', ''), ensureAnonymousSession()])
assert.deepEqual(results, [row, row, session])
assert.equal(joins, 1)
assert.equal(heartbeats, 2) // initial touch and immediate heartbeat
let release
repository.touchMember = async () => {
  heartbeats++
  if (heartbeats === 3) await new Promise(resolve => { release = resolve })
}
window.dispatchEvent(new Event('online'))
window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
assert.equal(heartbeats, 3, 'wake must touch the current membership only once while a request is pending')
release()
await new Promise(resolve => setImmediate(resolve))
assert.equal(heartbeats, 4)
assert.equal(joins, 1)
await controller.leaveSession()
window.dispatchEvent(new Event('online'))
assert.equal(heartbeats, 4, 'leave must remove wake listeners')
assert.equal(signIns, 2)
assert.equal(await ensureAnonymousSession(), session)
assert.equal(signIns, 2)

const now = Date.parse('2026-12-25T19:20:53Z')
const active = { role: 'candidate', display_name: 'Candidate', id: 'one', last_seen: new Date(now).toISOString(), state_updated_at: new Date(now).toISOString() }
const blank = { ...active, id: 'two', state_updated_at: null }
const other = { ...active, id: 'three', last_seen: new Date(now - 30_001).toISOString() }
assert.deepEqual(confirmedMembers([active, blank]), [active])
assert.deepEqual(confirmedMembers([active, blank, other]), [active, other])
assert.equal(confirmedMembers([active, { ...blank, state_updated_at: active.state_updated_at }]).length, 2)
assert.equal(candidatePresence(active, now + 30_000).online, true)
assert.equal(candidatePresence(other, now).online, false)
assert.equal(candidatePresence({ ...active, last_seen: 'invalid' }, now).online, false)
console.log('Teaching join and candidate presence regressions passed')
