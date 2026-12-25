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
  const result = await fetch(DEFAULT_SUPABASE_URL + '/auth/v1/user', {
    headers: { authorization, apikey: DEFAULT_SUPABASE_PUBLISHABLE_KEY },
    redirect: 'error', signal: AbortSignal.timeout(8000),
  })
  if (result.status === 401 || result.status === 403) return null
  if (!result.ok) throw new Error('Authentication unavailable')
  const user = await result.json() as { id?: string; email?: string; is_anonymous?: boolean }
  return user.is_anonymous !== true && typeof user.email === 'string' && user.email.trim() &&
    typeof user.id === 'string' && /^[a-f0-9-]{36}$/i.test(user.id) ? user.id : null
}

export async function sessionV3Gateway(request: Request, rooms?: Rooms) {
  const url = new URL(request.url)
  const action = url.pathname.slice('/api/session-v3/'.length)
  if (request.method !== 'POST') return fail(405, 'POST required')
  if (request.headers.get('Origin') !== url.origin) return fail(403, 'Origin not allowed')
  if (url.search || (!hostActions.has(action) && !guestActions.has(action))) return fail(404, 'Unknown operation')
  if (!rooms) return fail(503, 'Session service unavailable')
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return fail(415, 'JSON required')
  const input = await readBody(request, action).catch(() => null)
  if (!input) return fail(400, 'Invalid request')
  try {
    let id: RoomId
    if (hostActions.has(action)) {
      const instructor = await verifiedInstructor(request)
      if (!instructor) return fail(401, 'Sign in to an instructor account again.')
      id = rooms.idFromName('anaesth:' + instructor)
    } else {
      if (typeof input.room !== 'string' || !key.test(input.room)) return fail(400, 'Invalid room')
      try { id = rooms.idFromString(input.room) } catch { return fail(410, 'Session unavailable') }
    }
    // Never pass browser headers, user identity or bearer credentials to the room.
    const fields = {
      session: input.session, revision: input.revision, ticket: input.ticket,
      claim: input.claim, name: input.name, watch: input.watch, writer: input.writer, snapshot: input.snapshot, sequence: input.sequence,
    }
    return await rooms.get(id).fetch(new Request('https://room.internal/' + action, {
      method: 'POST', body: JSON.stringify(fields),
    }))
  } catch {
    return fail(503, 'Session service unavailable. Please try again.')
  }
}
