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
}
export type Candidate = { room: string; claim: string; ticket?: string }
export type Joined = { joined: true; name: string }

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
  return new URL('/?sessionMode=simulation&join=1#v3=' + room.room + '.' + room.ticket, location.origin).href
}

const storageKey = 'loppjusim-v3-candidate'
const key = /^[a-f0-9]{64}$/

export function saveCandidate(candidate: Candidate | null) {
  try {
    if (candidate) sessionStorage.setItem(storageKey, JSON.stringify(candidate))
    else sessionStorage.removeItem(storageKey)
  } catch { /* Private browsing may prevent recovery after a reload. */ }
}

// Consume the URL once, before React Strict Mode can mount the form twice.
export function readCandidate(): Candidate | null {
  const match = /^#v3=([a-f0-9]{64})\.([a-f0-9]{64})$/.exec(location.hash)
  if (match) {
    const claim = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
    const candidate = { room: match[1], ticket: match[2], claim }
    saveCandidate(candidate)
    history.replaceState(history.state, '', location.pathname + location.search)
    return candidate
  }
  if (location.hash) return null
  try {
    const candidate = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (candidate && key.test(candidate.room) && key.test(candidate.claim) &&
      (!candidate.ticket || key.test(candidate.ticket))) return candidate
  } catch { /* No recoverable candidate in this tab. */ }
  return null
}
