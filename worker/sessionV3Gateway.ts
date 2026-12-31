import { AuthClient } from '@supabase/supabase-js'
import { fetchSigningKeys, issuer } from './sessionV3SigningKeys.mjs'
import type { JWK } from '@supabase/supabase-js'

declare const __V3_PUBLIC_KEYS__: JWK[]
const buildKeys = typeof __V3_PUBLIC_KEYS__ === 'undefined' ? [] : __V3_PUBLIC_KEYS__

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
    if (size > (action === 'publish' ? 54000 : 2048)) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
  const input = JSON.parse(text + decoder.decode())
  return input && typeof input === 'object' && !Array.isArray(input) ? input : null
}

async function verifiedInstructor(request: Request) {
  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(authorization)) return null
  const auth = new AuthClient({
    url: issuer, storageKey: 'session-v3-instructor', fetch: fetchSigningKeys,
    persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, skipAutoInitialize: true,
  })
  const { data, error } = await auth.getClaims(authorization.slice(7), { jwks: { keys: buildKeys } })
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
  if (input.candidateDisplay !== undefined && action !== 'publish') return fail(400, 'Invalid candidate display request')
  if (input.resume !== undefined && (action !== 'heartbeat' || typeof input.resume !== 'boolean'))
    return fail(400, 'Invalid resume request')
  if (input.alarmDefaults !== undefined && action !== 'start') return fail(400, 'Invalid alarm defaults')
  // Only an instructor checkpoint needs the larger body allowance.
  if (action === 'publish' && input.interventions?.v !== 2 &&
      new TextEncoder().encode(JSON.stringify(input)).length > 4096) return fail(400, 'Invalid request')
  if (input.interventions !== undefined || input.nibp !== undefined || input.tof !== undefined || input.alarmLimits !== undefined ||
      input.clock !== undefined || input.clockRevision !== undefined) {
    const allowed = action === 'publish' ? ['room', 'session', 'writer', 'sequence', 'snapshot', 'interventions', 'nibp', 'tof', 'alarmLimits', 'clock', 'candidateDisplay', 'scenario']
      : action === 'follow' ? ['room', 'claim', 'sequence', 'base', 'change', 'interventions', 'nibp', 'tof', 'alarmLimits', 'clockRevision', 'scenario'] : []
    if (Object.keys(input).some(key => !allowed.includes(key))) return fail(400, 'Invalid intervention request')
  }
  let id: RoomId
  if (hostActions.has(action)) {
    const instructor = await verifiedInstructor(request).catch(() => undefined)
    if (instructor === undefined) {
      console.warn('session-v3 instructor verification failed', action)
      return fail(503, buildKeys.length
        ? 'Could not verify the instructor account. (V3-AUTH-KEY)'
        : 'Could not load the project signing keys. (V3-AUTH-LOAD)')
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
      alarmDefaults: input.alarmDefaults,
      candidateDisplay: input.candidateDisplay, scenario: input.scenario,
      session: input.session, revision: input.revision, ticket: input.ticket,
      claim: input.claim, resume: input.resume, watch: input.watch, writer: input.writer, snapshot: input.snapshot, sequence: input.sequence,
      clock: input.clock, clockRevision: input.clockRevision,
      change: input.change, base: input.base, interventions: input.interventions, nibp: input.nibp, tof: input.tof, alarmLimits: input.alarmLimits,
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
