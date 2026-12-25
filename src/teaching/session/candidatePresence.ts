import type { SharedTeachingMemberRow } from './types'

// Joining creates a provisional row. Both teaching adapters set state_updated_at
// on the first heartbeat. Keep established participants, including offline ones.
export function confirmedMembers<T extends SharedTeachingMemberRow>(members: T[]) {
  return members.filter(member => member.role !== 'candidate' || member.state_updated_at !== null)
}

export function candidatePresence(member: SharedTeachingMemberRow, now: number) {
  const ageMs = Math.max(0, now - Date.parse(member.last_seen))
  const online = ageMs <= 30_000
  const ageSeconds = Number.isFinite(ageMs) ? Math.ceil(ageMs / 1000) : Infinity
  return { ageSeconds, online }
}
