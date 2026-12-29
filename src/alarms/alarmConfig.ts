import config from './alarmConfig.json'
import type { AlarmLimits } from '../alarmTypes'
import type { SharedAlarmEvaluation } from './useSharedAlarmController'

type Definition = Pick<SharedAlarmEvaluation, 'label' | 'immediateCritical'> & { priority: 'warning' | 'critical'; bannerPriority: number }
type Input = Omit<Definition, 'priority' | 'bannerPriority'> & { priority: string; bannerPriority: number }

// Keep the numeric display order separate from the severity used for sound,
// escalation and logging. Reject invalid configuration before it reaches a panel.
export function definitions<K extends string>(entries: Record<K, Input>) {
  const result = {} as Record<K, Definition & { key: K }>
  for (const key of Object.keys(entries) as K[]) {
    const entry = entries[key]
    if (!Number.isInteger(entry.bannerPriority) || entry.bannerPriority < 1 || entry.bannerPriority > 10)
      throw new RangeError(`Invalid banner priority for ${key}: expected an integer from 1 to 10`)
    if (entry.priority !== 'critical' && entry.priority !== 'warning')
      throw new Error(`Invalid severity for ${key}`)
    result[key] = { key, ...entry, priority: entry.priority }
  }
  return result
}

export const mvDefaults: Readonly<AlarmLimits> = config.mvLimits
export const mvAlarms = definitions(config.mv)
export const monitorAlarms = definitions(config.monitor)
export const mvLowSpo2Threshold = config.mv.spo2Low.fixedBelow
