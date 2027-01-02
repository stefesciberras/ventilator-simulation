import { supabase } from '../session/supabase'

export type HostRoom = {
  session: string
  watch: string
  expires: number
  revision: number
  candidate: string | null
  pending: boolean
  room: string
  ticket?: string
  code?: string
  codeRequest: string | null
  codeExpires: number | null
  canIssueCode: boolean
}
export type Candidate = { room: string; claim: string; ticket?: string; requestId?: string }
export type Joined = { joined: true }
export const lobbyPath = '/?sessionMode=simulation'
export const candidatePath = lobbyPath + '&join=1'

export class RoomError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export async function roomRequest<T>(action: string, fields: object, instructor = false, signal?: AbortSignal): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (instructor) {
    const { data, error } = await supabase.auth.getSession()
    if (error || !data.session) throw new RoomError(401, 'Sign in to your instructor account again.')
    headers.authorization = 'Bearer ' + data.session.access_token
  }
  const response = await fetch('/api/session-v3/' + action, {
    method: 'POST', headers, body: JSON.stringify(fields), cache: 'no-store',
    redirect: 'error', referrerPolicy: 'no-referrer', signal: signal ?? AbortSignal.timeout(12000),
  })
  const result = await response.json()
  if (!result || typeof result !== 'object') throw new RoomError(503, 'Session service unavailable.')
  if (!response.ok) throw new RoomError(response.status, result.error || 'Session unavailable.')
  return result
}

export function inviteUrl(room: HostRoom) {
  if (!room.ticket || !room.room) return ''
  return new URL(candidatePath + '#v3=' + room.room + '.' + room.ticket, location.origin).href
}

const storageKey = 'loppjusim-v3-candidate'
const key = /^[a-f0-9]{64}$/
const requestId = /^[A-F0-9]{8}$/
export const newClaim = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')

export async function requestCode(code: string, claim = newClaim()): Promise<Candidate> {
  const result = await roomRequest<{ room: string; requestId: string }>('request-code', { code, claim })
  if (typeof result.room !== 'string' || !key.test(result.room) ||
      typeof result.requestId !== 'string' || !requestId.test(result.requestId)) throw new RoomError(503, 'Unable to request access.')
  // Only the pending claim and its reference survive a reload, never the code.
  const pending = { room: result.room, claim, requestId: result.requestId }
  saveCandidate(pending)
  return pending
}

export function saveCandidate(candidate: Candidate | null) {
  try {
    if (candidate) sessionStorage.setItem(storageKey, JSON.stringify(candidate))
    else sessionStorage.removeItem(storageKey)
  } catch { /* Private browsing may prevent recovery after a reload. */ }
}

// Strip the invitation from the address bar before React mounts.
export function readCandidate(): Candidate | null {
  const match = /^#v3=([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(location.hash)
  if (match) {
    const claim = newClaim()
    const candidate = { room: match[1], ticket: match[2], claim }
    saveCandidate(candidate)
    history.replaceState(history.state, '', location.pathname + location.search)
    return candidate
  }
  if (location.hash) return null
  try {
    const candidate = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (candidate && key.test(candidate.room) && key.test(candidate.claim) &&
      (!candidate.ticket || key.test(candidate.ticket)) &&
      (!candidate.requestId || (!candidate.ticket && requestId.test(candidate.requestId)))) return candidate
  } catch { /* No recoverable candidate in this tab. */ }
  return null
}

export type SimulationLink =
  | { role: 'instructor'; room: string; session: string }
  | { role: 'candidate'; room: string; claim: string }

const hostKey = 'loppjusim-v3-instructor'

export async function joinInvitation(candidate: Candidate, signal: AbortSignal) {
  const result = await roomRequest<Joined>('join', candidate, false,
    AbortSignal.any([signal, AbortSignal.timeout(12000)]))
  if (signal.aborted) return
  if (result.joined !== true) throw new RoomError(503, 'Unable to join the simulation.')
  // Keep only the tab claim, not the reusable invitation, after joining.
  openMonitor({ room: candidate.room, claim: candidate.claim }, true)
}

export function openMonitor(room: HostRoom | Candidate, replace = false) {
  const role = 'session' in room ? 'instructor' : 'candidate'
  if ('session' in room) {
    sessionStorage.setItem(hostKey, JSON.stringify({ room: room.room, session: room.session }))
  } else {
    if (room.ticket || room.requestId) throw new Error('Join first')
    saveCandidate(room)
    if (readCandidate()?.claim !== room.claim) throw new Error('Storage unavailable')
  }
  const url = '/edumon/ana?simulation=' + role
  if (replace) location.replace(url)
  else location.assign(url)
}

// The URL is only a navigation hint. Membership is verified by the Worker.
export function monitorLink(): SimulationLink | null {
  if (typeof location === 'undefined' || location.pathname !== '/edumon/ana' || location.hash) return null
  const role = new URLSearchParams(location.search).get('simulation')
  if (role === 'candidate') {
    const guest = readCandidate()
    if (guest && !guest.ticket && !guest.requestId) return { role, room: guest.room, claim: guest.claim }
  }
  if (role === 'instructor') {
    try {
      const host = JSON.parse(sessionStorage.getItem(hostKey) ?? 'null')
      if (host && key.test(host.room) && key.test(host.session)) return { role, room: host.room, session: host.session }
    } catch { /* No recoverable instructor */ }
  }
  return null
}
