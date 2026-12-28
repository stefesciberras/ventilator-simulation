import { edumonAlarmLimits, type EdumonAlarmLimits } from './alarmLimits.mjs'
import { localAlarmLogCursor, selectAlarmLog, recordAcceptedAlarmLimit, recordSessionLogEvent } from '../teaching/session/sessionLog'
import type { SimulationLink } from '../session-management/simulationRoom'

export type LimitAdjustment = {
  key: keyof EdumonAlarmLimits
  from: number
  to: number
  simulationTime: number
}

export type CompletedLimit = LimitAdjustment & { id: string }
export type AcceptedLimit = CompletedLimit & { sequence: number; actor: SimulationLink['role'] }

function alarmEvent({ key, from, to, simulationTime }: LimitAdjustment) {
  const pair = edumonAlarmLimits.definitions.find(p => p.lowKey === key || p.highKey === key)
  if (!pair || from === to || !Number.isFinite(simulationTime)) return
  const bound = key === pair.lowKey ? 'lower' : 'upper'
  const { unit, label, id } = pair
  const decimals = String(pair.step).split('.')[1]?.length ?? 0
  return {
    category: 'alarm' as const,
    eventType: 'alarm.limit.changed',
    label: `${label} ${bound} limit ${from.toFixed(decimals)} → ${to.toFixed(decimals)} ${unit}`,
    simulationTimeSeconds: simulationTime,
    details: { parameter: id, bound, from, to, unit, simulationTimeSeconds: simulationTime },
  }
}

export function recordStandaloneLimit(adjustment: LimitAdjustment) {
  const event = alarmEvent(adjustment)
  if (event) void recordSessionLogEvent(event).catch(() => undefined)
}

export const alarmLogRun = (link: SimulationLink) => link.room + '.' + link.role

// Consume only room-confirmed events. The cursor is saved alongside the rows,
// including after a local clear, so a reconnect cannot replay the same edit.
export function simulationAlarmLog(link: SimulationLink) {
  const run = alarmLogRun(link)
  return {
    cursor: () => localAlarmLogCursor('anaesth', run),
    accept(entries: AcceptedLimit[], logId?: string) {
      if (logId) selectAlarmLog('anaesth', run, logId)
      for (const entry of entries) {
        const event = alarmEvent(entry)
        if (event) recordAcceptedAlarmLimit('anaesth', run, entry.actor, entry.sequence, event)
      }
    },
  }
}
