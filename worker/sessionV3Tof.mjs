// A TOF press is a monitor observation, not a clinical command. Only the
// candidate can submit it. The room keeps a single numbered observation.
export function validTof(input) {
  if (!input || !Object.keys(input).every(k => ['scope', 'revision', 'reading'].includes(k)) ||
      typeof input.scope !== 'string' || !/^[a-f0-9-]{36}$/.test(input.scope) ||
      !Number.isSafeInteger(input.revision) || input.revision < 1) return false
  const r = input.reading
  return r === undefined || (r && Object.keys(r).length === 2 &&
    Number.isInteger(r.count) && r.count >= 0 && r.count <= 4 &&
    Number.isFinite(r.ratio) && r.ratio >= 0 && r.ratio <= 1 && (r.count === 4 || r.ratio === 0))
}

export function exchangeTof(room, input, now, instructor) {
  const generation = room.interventions?.generation ?? 0
  if (room.tof?.generation !== generation) room.tof = { generation, scope: crypto.randomUUID(), revision: 0 }
  const state = room.tof
  if (instructor) return { ...state, now }
  if (input?.scope === state.scope) {
    if (!room.snapshot?.paused && input.revision === state.revision + 1) {
      state.revision = input.revision
      state.startedAt = now
      delete state.reading
    }
    // A result can arrive with the press after a lost response. Later
    // retries cannot change the first completed value or restart the cue.
    if (input.revision === state.revision && !state.reading && input.reading) state.reading = input.reading
  }
  return { scope: state.scope, revision: state.revision, complete: Boolean(state.reading) }
}
