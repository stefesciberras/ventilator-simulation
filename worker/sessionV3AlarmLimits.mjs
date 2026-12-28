import { validAlarmLimits, sameAlarmLimits, mergeAlarmLimits } from '../src/session-management/alarmLimits.mjs'

export function validAlarmExchange(input) {
  return input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(key => key === 'revision' || key === 'values') &&
    Number.isSafeInteger(input.revision) && input.revision >= 0 &&
    (input.values === undefined || validAlarmLimits(input.values))
}

// Only an authenticated instructor publish commits a proposal. Limits have
// their own revision so a slider cannot invalidate a ventilator request.
export function exchangeAlarmLimits(room, input, instructor) {
  if (!input) return
  const current = room.alarmLimits
  const candidate = room.candidate
  if (!instructor) {
    if (!current) return
    if (input.revision === current.revision && input.values) {
      if (sameAlarmLimits(input.values, current.values)) delete candidate.alarmLimits
      else candidate.alarmLimits = input.values
    }
    return { ...current, pending: Boolean(candidate.alarmLimits) }
  }
  if (!current) {
    if (input.revision === 0 && input.values) room.alarmLimits = { revision: 1, values: input.values }
  } else if (input.revision === current.revision) {
    const local = input.values ?? current.values
    const values = candidate?.alarmLimits
      ? mergeAlarmLimits(current.values, local, candidate.alarmLimits) : local
    if (candidate) delete candidate.alarmLimits
    if (!sameAlarmLimits(values, current.values)) room.alarmLimits = { revision: current.revision + 1, values }
  }
  return room.alarmLimits
}
