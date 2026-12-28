import { edumonAlarmLimits, matchingAdjustments } from '../src/edumon/alarmLimits.mjs'

const logId = /^[a-f0-9-]{36}$/
const pairs = edumonAlarmLimits.definitions
const pairFor = key => pairs.find(p => p.lowKey === key || p.highKey === key)
const samePair = (a, b, pair) => a[pair.lowKey] === b[pair.lowKey] && a[pair.highKey] === b[pair.highKey]

function validAdjustment(edit) {
  if (!edit || typeof edit !== 'object' || Object.keys(edit).length !== 5 ||
      typeof edit.id !== 'string' || !logId.test(edit.id) ||
      !Number.isFinite(edit.simulationTime) || edit.simulationTime < 0 || edit.from === edit.to) return false
  const pair = pairFor(edit.key)
  if (!pair) return false
  const valid = value => edumonAlarmLimits.valid({
    ...edumonAlarmLimits.defaults, [pair.lowKey]: value, [pair.highKey]: value,
  })
  return valid(edit.from) && valid(edit.to)
}

export function validAlarmExchange(input) {
  return input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(key => ['revision', 'values', 'completed', 'after', 'logId'].includes(key)) &&
    Number.isSafeInteger(input.revision) && input.revision >= 0 &&
    (input.values === undefined || edumonAlarmLimits.valid(input.values)) &&
    (input.logId === undefined || typeof input.logId === 'string' && logId.test(input.logId)) &&
    (input.after === undefined || Number.isSafeInteger(input.after) && input.after >= 0) &&
    (input.completed === undefined || Array.isArray(input.completed) && input.completed.length <= 64 &&
      input.completed.every(validAdjustment))
}

// Only an authenticated instructor publish commits a proposal. Limits have
// their own revision so a slider cannot invalidate a ventilator request.
export function exchangeAlarmLimits(room, input, instructor) {
  if (!input) return
  const current = room.alarmLimits
  const candidate = room.candidate
  const respond = pending => {
    const reply = { ...room.alarmLimits, pending }
    if (input.after !== undefined) {
      const log = room.alarmLimitLog ??= { open: {}, entries: [] }
      // A Durable Object ID is reused by an instructor across sessions.
      // Issue a distinct, non-credential log ID for the lifetime of this room.
      reply.logId = log.id ??= crypto.randomUUID()
      const after = input.logId === reply.logId ? input.after : 0
      if (log.entries.at(-1)?.sequence > after) reply.events = log.entries.filter(row => row.sequence > after)
    }
    return reply
  }
  if (!instructor) {
    if (!current) return
    if (input.revision === current.revision && (input.values || input.completed?.length)) {
      if (!input.completed?.length && edumonAlarmLimits.same(input.values, current.values)) delete candidate.alarmLimits
      else candidate.alarmLimits = { values: input.values ?? current.values, completed: input.completed }
    }
    return respond(Boolean(candidate.alarmLimits))
  }
  if (!current) {
    if (input.revision !== 0 || !input.values) return
    room.alarmLimits = { revision: 1, values: input.values }
  } else if (input.revision === current.revision) {
    const local = input.values ?? current.values
    const proposal = candidate?.alarmLimits
    const values = proposal ? edumonAlarmLimits.merge(current.values, local, proposal.values) : local
    if (candidate) delete candidate.alarmLimits
    if (!edumonAlarmLimits.same(values, current.values)) room.alarmLimits = { revision: current.revision + 1, values }
    // A long drag may have published its last value before pointer release.
    // Remember the accepted writer per pair, not a row for each movement.
    const log = room.alarmLimitLog ??= { open: {}, entries: [] }
    for (const pair of pairs) {
      if (samePair(values, current.values, pair)) continue
      const actor = samePair(local, current.values, pair) ? 'candidate' : 'instructor'
      for (const key of [pair.lowKey, pair.highKey]) {
        if (values[key] !== current.values[key]) log.open[key] = actor
        else if (log.open[key] !== actor) delete log.open[key]
      }
    }
    for (const [actor, source, completed] of [
      ['instructor', local, input.completed], ['candidate', proposal?.values, proposal?.completed],
    ]) {
      if (!completed?.length) continue
      const keys = new Set()
      for (const edit of matchingAdjustments(completed, values)) {
        if (log.open[edit.key] !== actor || !samePair(source, values, pairFor(edit.key)) ||
            log.entries.some(row => row.id === edit.id)) continue
        log.entries.push({ ...edit, actor, sequence: (log.entries.at(-1)?.sequence ?? 0) + 1 })
        keys.add(edit.key)
      }
      for (const key of keys) delete log.open[key]
    }
    if (log.entries.length > 2000) log.entries.splice(0, log.entries.length - 2000)
  }
  return respond()
}
