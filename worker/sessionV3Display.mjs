// Presentation only. Never accept a display state from a candidate, and do
// not add these commands to a patient snapshot or the clinical journal.
const allowed = new Set(['monitor-inv-bp', 'monitor-bis', 'monitor-temp', 'monitor-capnography'])
const count = n => Number.isSafeInteger(n) && n >= 0
const record = value => value && typeof value === 'object' && !Array.isArray(value)

export function validDisplayRequest(input) {
  if (input === true) return true // Discover the active target on the existing publish.
  return record(input) && Object.keys(input).length === 4 &&
    typeof input.scope === 'string' && /^[a-f0-9-]{36}$/.test(input.scope) &&
    count(input.generation) && count(input.revision) && input.revision > 0 &&
    record(input.changes) && Object.keys(input.changes).length > 0 &&
    Object.entries(input.changes).every(([id, enabled]) => allowed.has(id) && typeof enabled === 'boolean')
}

export function publishDisplay(room, input, now) {
  const generation = room.interventions?.generation ?? 0
  if (room.candidateDisplay?.generation !== generation) delete room.candidateDisplay
  if (!input || !(room.candidate?.monitorUntil > now)) return
  const display = room.candidateDisplay ??= { scope: crypto.randomUUID(), generation, revision: 0, commands: {} }
  // An old writer, a different candidate, a reset or a lost acknowledgement
  // must never turn a retry into a new command. Keep only the last per monitor.
  if (input.scope === display.scope && input.generation === generation && input.revision === display.revision + 1) {
    display.revision = input.revision
    for (const [id, enabled] of Object.entries(input.changes))
      display.commands[id] = { revision: display.revision, enabled }
  }
  return display
}
