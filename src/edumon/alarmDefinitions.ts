import type { SharedAlarmEvaluation } from '../alarms/useSharedAlarmController'
import { getActionRuntimeSimulationTime } from '../edusim/actions/ActionRuntime'
import { applyEdumonActionPhysiology } from './actionPhysiology'
import { isEdumonAlarmParameterDisplayed, resolveNibpAlarmState, type PressureLimits } from './alarmSources'
import { currentEdumonRespiratorySpO2 } from './respiratoryPhysiology'
import type { MonitorMeasurements, MonitorPatientState } from './types'
import { edumonAlarmLimits, type EdumonAlarmLimits } from './alarmLimits.mjs'

export type { EdumonAlarmLimits }
export const DEFAULT_EDUMON_ALARM_LIMITS = edumonAlarmLimits.defaults

// Invalid or absent readings cannot cross a limit. Equality is in range.
function outside(value: number | null | undefined, limit: number, direction: 'low' | 'high') {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 &&
    (direction === 'low' ? value < limit : value > limit)
}

/** EDUMON owns threshold meaning; shared core owns what happens after activation. */
export function evaluateEdumonAlarms(
  patient: MonitorPatientState,
  meanPressure: number | null,
  limits: EdumonAlarmLimits = DEFAULT_EDUMON_ALARM_LIMITS,
  arterial?: Pick<MonitorMeasurements, 'systolicPressure' | 'diastolicPressure'>,
): SharedAlarmEvaluation[] {
  const effectivePatient = applyEdumonActionPhysiology(patient, getActionRuntimeSimulationTime())
  const organisedRhythm = effectivePatient.rhythm !== 'ventricular-fibrillation' && effectivePatient.rhythm !== 'asystole'
  const physiologicalSpo2 = currentEdumonRespiratorySpO2(effectivePatient.spo2)
  const invasiveBloodPressureDisplayed = () => isEdumonAlarmParameterDisplayed('invasiveBloodPressure')
  const cuff = (parameter: 'systolic' | 'diastolic' | 'mean', key: keyof PressureLimits, direction: 'low' | 'high') => () => {
    const sample = resolveNibpAlarmState(limits)
    return Boolean(sample && outside(sample.reading[parameter], sample.limits[key], direction))
  }

  const pressures: SharedAlarmEvaluation[] = []
  if (arterial) {
    for (const [parameter, label, value] of [
      ['systolic', 'SYS', arterial.systolicPressure],
      ['diastolic', 'DIA', arterial.diastolicPressure],
    ] as const) {
      const low = parameter === 'systolic' ? 'systolicLow' : 'diastolicLow'
      const high = parameter === 'systolic' ? 'systolicHigh' : 'diastolicHigh'
      const priority = parameter === 'systolic' ? 'critical' : 'warning'
      pressures.push(
        { key: low, label: 'LOW ART ' + label, active: outside(value, limits[low], 'low'), eligible: invasiveBloodPressureDisplayed, priority },
        { key: high, label: 'HIGH ART ' + label, active: outside(value, limits[high], 'high'), eligible: invasiveBloodPressureDisplayed, priority: 'warning' },
        { key: 'nibp' + label + 'Low', label: 'LOW NIBP ' + label, active: cuff(parameter, low, 'low'), priority },
        { key: 'nibp' + label + 'High', label: 'HIGH NIBP ' + label, active: cuff(parameter, high, 'high'), priority: 'warning' },
      )
    }
  }

  return [
    { key: 'heartRateLow', label: 'LOW HEART RATE', active: organisedRhythm && effectivePatient.heartRate < limits.heartRateLow, priority: 'warning' },
    { key: 'heartRateHigh', label: 'HIGH HEART RATE', active: organisedRhythm && effectivePatient.heartRate > limits.heartRateHigh, priority: 'warning' },
    ...pressures,
    { key: 'mapLow', label: 'LOW ARTERIAL PRESSURE', active: outside(meanPressure, limits.mapLow, 'low'), eligible: invasiveBloodPressureDisplayed, priority: 'critical' },
    { key: 'mapHigh', label: 'HIGH ARTERIAL PRESSURE', active: outside(meanPressure, limits.mapHigh, 'high'), eligible: invasiveBloodPressureDisplayed, priority: 'warning' },
    { key: 'nibpMapLow', label: 'LOW NIBP', active: cuff('mean', 'mapLow', 'low'), priority: 'critical' },
    { key: 'nibpMapHigh', label: 'HIGH NIBP', active: cuff('mean', 'mapHigh', 'high'), priority: 'warning' },
    { key: 'spo2Low', label: 'LOW SpO₂', active: physiologicalSpo2 < limits.spo2Low, priority: 'critical' },
    { key: 'spo2High', label: 'HIGH SpO₂', active: physiologicalSpo2 > limits.spo2High, priority: 'warning' },
    { key: 'vf', label: 'VENTRICULAR FIBRILLATION', active: effectivePatient.rhythm === 'ventricular-fibrillation', priority: 'critical', immediateCritical: true },
    { key: 'asystole', label: 'ASYSTOLE', active: effectivePatient.rhythm === 'asystole', priority: 'critical', immediateCritical: true },
  ]
}
