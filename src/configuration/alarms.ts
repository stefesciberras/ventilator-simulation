import type { AlarmLimits } from '../alarmTypes'
import { monitorAlarms, mvAlarms, mvDefaults } from '../alarms/alarmConfig'
import { edumonAlarmLimits, legacyAlarmLimits, type EdumonAlarmLimits } from '../edumon/alarmLimits.mjs'
import type { SimulationProductId } from '../core/SimulationProductAdapter'
import type { ConfigurationModule } from './contracts'
import { hasExactKeys } from './resolve'

type Priorities<T> = Record<keyof T, number>

// A single document covers all products. Shared monitor keys are not copied
// into separate, potentially inconsistent Anaesth and ICU configurations.
export interface AlarmConfiguration {
  mvLimits: AlarmLimits
  monitorLimits: EdumonAlarmLimits
  mvPriorities: Priorities<typeof mvAlarms>
  monitorPriorities: Priorities<typeof monitorAlarms>
}

function priorities<K extends string>(definitions: Record<K, { bannerPriority: number }>): Record<K, number> {
  const values = {} as Record<K, number>
  for (const key of Object.keys(definitions) as K[]) values[key] = definitions[key].bannerPriority
  return values
}

function factory(): AlarmConfiguration {
  return {
    mvLimits: { ...mvDefaults },
    monitorLimits: { ...edumonAlarmLimits.defaults },
    mvPriorities: priorities(mvAlarms),
    monitorPriorities: priorities(monitorAlarms),
  }
}

// Match the existing MV control ranges, including the saved CO₂ fields.
// A configuration document must be valid as supplied, not silently clamped.
export const mvRanges: Record<keyof AlarmLimits, readonly [number, number, number]> = {
  pressureLimit: [5, 60, 1], peakPressure: [0, 60, 1], apneaTime: [15, 120, 5],
  co2Min: [0, 100, 1], co2Max: [0, 100, 1],
  minuteVentilationMin: [0, 20, 0.5], minuteVentilationMax: [0, 20, 0.5],
  tidalVolumeMin: [0, 1000, 10], tidalVolumeMax: [0, 1000, 10],
  respiratoryRateMin: [0, 40, 1], respiratoryRateMax: [0, 40, 1],
}

function validMvLimits(value: unknown): value is AlarmLimits {
  if (!hasExactKeys(value, Object.keys(mvRanges))) return false
  for (const [key, [min, max, step]] of Object.entries(mvRanges)) {
    const n = value[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (n - min) % step !== 0) return false
  }
  const limits = value as unknown as AlarmLimits
  return limits.peakPressure <= limits.pressureLimit && limits.co2Min <= limits.co2Max &&
    limits.minuteVentilationMin <= limits.minuteVentilationMax &&
    limits.tidalVolumeMin <= limits.tidalVolumeMax && limits.respiratoryRateMin <= limits.respiratoryRateMax
}

function validPriorities(
  value: unknown, definitions: Record<string, { bannerPriority: number }>, reserved: readonly string[],
) {
  return hasExactKeys(value, Object.keys(definitions)) && Object.entries(definitions).every(([key, definition]) => {
    const rank = value[key]
    return typeof rank === 'number' && Number.isInteger(rank) && rank >= 1 && rank <= 10 &&
      (!reserved.includes(key) || rank === definition.bannerPriority)
  })
}

function valid(value: unknown): value is AlarmConfiguration {
  return hasExactKeys(value, ['mvLimits', 'monitorLimits', 'mvPriorities', 'monitorPriorities']) &&
    validMvLimits(value.mvLimits) &&
    hasExactKeys(value.monitorLimits, Object.keys(edumonAlarmLimits.defaults)) &&
    edumonAlarmLimits.valid(value.monitorLimits) &&
    validPriorities(value.mvPriorities, mvAlarms, ['oxygenFailure']) &&
    validPriorities(value.monitorPriorities, monitorAlarms, ['bisLow', 'bisHigh'])
}

export const alarmConfiguration: ConfigurationModule<'alarms', AlarmConfiguration> = {
  id: 'alarms', schemaVersion: 1, factory, valid,
}

// Read-only projection for a future editor. The ICU panel owns only the
// existing legacy limit pairs. Neither projection changes monitor visibility.
export function alarmLimitsForProduct(values: AlarmConfiguration, product: SimulationProductId) {
  switch (product) {
    case 'mv': return { ...values.mvLimits }
    case 'anaesth': return { ...values.monitorLimits }
    case 'icu': return legacyAlarmLimits.restore(values.monitorLimits)
  }
}
