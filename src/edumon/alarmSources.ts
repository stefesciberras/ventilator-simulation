import { isActionToggleRunning } from '../edusim/actions/ActionRuntime'
import { EDUMON_MONITOR_DISPLAY_ACTION_IDS, isInstructorMonitorDisplayEnabled } from './monitorDisplayActions'
import type { EdumonAlarmLimits } from './alarmLimits.mjs'
import type { NibpSample } from '../session-management/nibp'

export type EdumonAlarmDisplayParameter = 'invasiveBloodPressure' | 'bis' | 'capnography' | 'temperature'

export type PressureLimits = Pick<EdumonAlarmLimits,
  'systolicLow' | 'systolicHigh' | 'diastolicLow' | 'diastolicHigh' | 'mapLow' | 'mapHigh'>

interface CompletedCuff {
  reading: NibpSample
  limits?: PressureLimits
  snapshot?: (limits: PressureLimits) => PressureLimits
}

let latestCuff: CompletedCuff | undefined

/**
 * True only while the corresponding monitor capability is actually displayed.
 * The legacy invasive-BP visibility attribute is also honoured so either UI
 * control can suppress the alarm source.
 */
export function isEdumonAlarmParameterDisplayed(parameter: EdumonAlarmDisplayParameter): boolean {
  if (typeof document === 'undefined') return false

  const actionId = EDUMON_MONITOR_DISPLAY_ACTION_IDS[parameter]
  const capabilityEnabled = isActionToggleRunning(actionId) || isInstructorMonitorDisplayEnabled(actionId)
  if (!capabilityEnabled) return false

  if (parameter === 'invasiveBloodPressure') {
    return document.documentElement.getAttribute('data-edumon-invasive-bp-visible') !== 'false'
  }

  return true
}

export function clearNibpMeasurementForAlarms(): void {
  latestCuff = undefined
}

/** Only a completed reading replaces the previous sample; cuff pressure is never a sample. */
export function recordNibpMeasurementForAlarms(reading: NibpSample, snapshot?: CompletedCuff['snapshot']): void {
  latestCuff = { reading, snapshot }
}

/** Freeze the thresholds, not the alarm lifecycle, on the first evaluation of this reading. */
export function resolveNibpAlarmState(limits: EdumonAlarmLimits) {
  if (!latestCuff) return
  if (!latestCuff.limits) {
    const { systolicLow, systolicHigh, diastolicLow, diastolicHigh, mapLow, mapHigh } = limits
    const pressure = { systolicLow, systolicHigh, diastolicLow, diastolicHigh, mapLow, mapHigh }
    latestCuff.limits = latestCuff.snapshot?.(pressure) ?? pressure
  }
  return { reading: latestCuff.reading, limits: latestCuff.limits }
}
