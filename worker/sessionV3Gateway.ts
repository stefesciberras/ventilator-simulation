import { DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_PUBLISHABLE_KEY } from '../src/session/defaultSupabase'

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

async function verifiedInstructor(request: Request) {
  const authorization = request.headers.get('authorization')
  if (!authorization || !/^Bearer [\w.-]+$/.test(authorization)) return null
  // Only the deployment's own project is trusted, never a browser-supplied URL.
  // Identify this server-side request independently of the instructor's browser.
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    const getUser = () => fetch(DEFAULT_SUPABASE_URL + '/auth/v1/user', {
      headers: {
        authorization, apikey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
        'user-agent': 'LoppjuSIM-Session-Worker/3', accept: 'application/json',
      },
      redirect: 'error', signal: controller.signal,
    })
    // Only retry a transient upstream 5xx, not a rejected account or a room write.
    // Both attempts share the same deadline.
    let result = await getUser()
    if (result.status >= 500) {
      await result.body?.cancel()
      result = await getUser()
    }
    if (result.status === 401 || result.status === 403) return null
    if (!result.ok) {
      console.warn('session-v3 auth response', result.status)
      throw new Error('Authentication unavailable')
    }
    const user = await result.json() as { id?: string; email?: string; is_anonymous?: boolean }
    return user.is_anonymous !== true && typeof user.email === 'string' && user.email.trim() &&
      typeof user.id === 'string' && /^[a-f0-9-]{36}$/i.test(user.id) ? user.id : null
  } finally {
    clearTimeout(timer)
  }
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
