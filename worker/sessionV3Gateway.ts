import { AuthClient } from '@supabase/supabase-js'
import { DEFAULT_SUPABASE_URL } from '../src/session/defaultSupabase'

type RoomId = { toString(): string }
type Rooms = {
  idFromName: (name: string) => RoomId
  idFromString: (id: string) => RoomId
  get: (id: RoomId) => { fetch: (request: Request) => Promise<Response> }
}

const hostActions = new Set(['resume', 'start', 'replace', 'end', 'attach'])
const guestActions = new Set(['observe', 'join', 'heartbeat', 'leave', 'publish', 'follow'])
const key = /^[a-f0-9]{64}$/
const fail = (status: number, error: string) => Response.json({ error }, {
  status, headers: { 'cache-control': 'no-store' },
})

async function readBody(request: Request, action: string) {
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > (action === 'publish' ? 4096 : 2048)) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
  const input = JSON.parse(text + decoder.decode())
  return input && typeof input === 'object' && !Array.isArray(input) ? input : null
}

const issuer = DEFAULT_SUPABASE_URL + '/auth/v1'
const jwksUrl = issuer + '/.well-known/jwks.json'

// Only the deployment's public signing keys are fetched. Do not send a bearer
// token to the key endpoint or let a missing key fall back to a user lookup.
async function fetchSigningKeys(target: RequestInfo | URL, init?: RequestInit) {
  if (String(target) !== jwksUrl || init?.method !== 'GET') {
    return Response.json({ message: 'Unknown signing key' }, { status: 401 })
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const load = () => fetch(jwksUrl, {
      headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal,
    })
    let result = await load()
    if (result.status >= 500) {
      await result.body?.cancel()
      result = await load()
    }
    if (!result.ok) throw new Error('Public signing keys unavailable')
    const jwks = await result.json() as { keys?: unknown[] }
    if (!Array.isArray(jwks.keys) || !jwks.keys.length) throw new Error('Missing signing keys')
    return Response.json(jwks)
  } finally {
    clearTimeout(timer)
  }
}

async function verifiedInstructor(request: Request) {
  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) return null
  const auth = new AuthClient({
    url: issuer, storageKey: 'session-v3-instructor', fetch: fetchSigningKeys,
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, skipAutoInitialize: true,
  })
  const { data, error } = await auth.getClaims(authorization.slice(7))
  if (error && error.name !== 'AuthInvalidJwtError' && error.status !== 401) {
    throw new Error('Verification unavailable')
  }
  if (!data) return null
  const { claims, header } = data
  const now = Math.floor(Date.now() / 1000)
  if (header.alg !== 'ES256' || claims.iss !== issuer || claims.aud !== 'authenticated' ||
    claims.role !== 'authenticated' || claims.is_anonymous !== false ||
    typeof claims.email !== 'string' || !claims.email.trim() ||
    !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
    (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now)) ||
    typeof claims.sub !== 'string' || !/^[a-f0-9-]{36}$/i.test(claims.sub)) return null
  return claims.sub
}

export async function sessionV3Gateway(request: Request, rooms?: Rooms) {
  const url = new URL(request.url)
  const action = url.pathname.slice('/api/session-v3/'.length)
  if (request.method !== 'POST') return fail(405, 'POST required')
  if (request.headers.get('Origin') !== url.origin) return fail(403, 'Origin not allowed')
  if (url.search || (!hostActions.has(action) && !guestActions.has(action))) return fail(404, 'Unknown operation')
  if (!rooms) return fail(503, 'Simulation room service is not configured. (V3-CONFIG)')
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail(415, 'JSON required')
  const input = await readBody(request, action).catch(() => null)
  if (!input) return fail(400, 'Invalid request')
  let id: RoomId
  if (hostActions.has(action)) {
    const instructor = await verifiedInstructor(request).catch(() => undefined)
    if (instructor === undefined) {
      console.warn('session-v3 instructor verification failed', action)
      return fail(503, 'Could not verify the instructor account. Try again. (V3-AUTH)')
    }
    if (!instructor) return fail(401, 'Sign in to an instructor account again.')
    try { id = rooms.idFromName('anaesth:' + instructor) } catch { return roomFailure(action) }
  } else {
    if (typeof input.room !== 'string' || !key.test(input.room)) return fail(400, 'Invalid room')
    try { id = rooms.idFromString(input.room) } catch { return fail(410, 'Session unavailable') }
  }
  try {
    // Never pass browser headers, user identity or bearer credentials to the room.
    const fields = {
      session: input.session, revision: input.revision, ticket: input.ticket,
      claim: input.claim, name: input.name, watch: input.watch, writer: input.writer, snapshot: input.snapshot, sequence: input.sequence,
    }
    const response = await rooms.get(id).fetch(new Request('https://room.internal/' + action, {
      method: 'POST', body: JSON.stringify(fields),
    }))
    return response.status >= 500 ? roomFailure(action) : response
  } catch {
    return roomFailure(action)
  }
}

// Log only the operation and stage, never headers, room IDs, tokens or exception text.
function roomFailure(action: string) {
  console.warn('session-v3 room unavailable', action)
  return fail(503, 'Could not reach the simulation room. Try again. (V3-ROOM)')
}
