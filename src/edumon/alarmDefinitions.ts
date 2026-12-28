import type { SharedAlarmEvaluation } from '../alarms/useSharedAlarmController'
import { getActionRuntimeSimulationTime } from '../edusim/actions/ActionRuntime'
import { applyEdumonActionPhysiology } from './actionPhysiology'
import { isEdumonAlarmParameterDisplayed, resolveNibpAlarmState, type PressureLimits } from './alarmSources'
import { currentEdumonRespiratorySpO2, latestEdumonRespiratoryOutput } from './respiratoryPhysiology'
import type { MonitorMeasurements, MonitorPatientState } from './types'
import { edumonAlarmLimits, type EdumonAlarmLimits } from './alarmLimits.mjs'

export type { EdumonAlarmLimits }
export const DEFAULT_EDUMON_ALARM_LIMITS = edumonAlarmLimits.defaults

// Invalid or absent readings cannot cross a limit. Equality is in range.
function outside(value: number | null | undefined, limit: number, direction: 'low' | 'high', allowZero = false) {
  return typeof value === 'number' && Number.isFinite(value) && (allowZero ? value >= 0 : value > 0) &&
    (direction === 'low' ? value < limit : value > limit)
}

// Read the live output on the controller clock, not the set rate or the tile's
// initial placeholders. A measured zero rate is valid, but without breathing
// the alveolar CO₂ estimate is not a new end-tidal measurement.
function respiratoryAlarms(limits: EdumonAlarmLimits): SharedAlarmEvaluation[] {
  const eligible = () => isEdumonAlarmParameterDisplayed('capnography')
  const rate = () => latestEdumonRespiratoryOutput()?.respiratoryRate
  const etco2 = () => {
    const output = latestEdumonRespiratoryOutput()
    return output && Number.isFinite(output.respiratoryRate) && output.respiratoryRate > 0 &&
      Number.isFinite(output.alveolarVentilationLMin) && output.alveolarVentilationLMin > 0
      ? output.estimatedEtCo2MmHg : undefined
  }
  return [
    { key: 'etco2Low', label: 'LOW EtCO₂', eligible, active: () => outside(etco2(), limits.etco2Low, 'low'), priority: 'critical' },
    { key: 'etco2High', label: 'HIGH EtCO₂', eligible, active: () => outside(etco2(), limits.etco2High, 'high'), priority: 'warning' },
    { key: 'respiratoryRateLow', label: 'LOW RR', eligible, active: () => outside(rate(), limits.respiratoryRateLow, 'low', true), priority: 'warning' },
    { key: 'respiratoryRateHigh', label: 'HIGH RR', eligible, active: () => outside(rate(), limits.respiratoryRateHigh, 'high', true), priority: 'warning' },
  ]
}

function temperatureAlarms(temperature: number | undefined, limits: EdumonAlarmLimits): SharedAlarmEvaluation[] {
  const eligible = () => isEdumonAlarmParameterDisplayed('temperature')
  // Use the effective model value, never the display's 37 °C fallback.
  return [
    { key: 'temperatureLow', label: 'LOW TEMPERATURE', eligible, active: outside(temperature, limits.temperatureLow, 'low'), priority: 'warning' },
    { key: 'temperatureHigh', label: 'HIGH TEMPERATURE', eligible, active: outside(temperature, limits.temperatureHigh, 'high'), priority: 'warning' },
  ]
}

/** EDUMON owns threshold meaning; shared core owns what happens after activation. */
export function evaluateEdumonAlarms(
  patient: MonitorPatientState,
  meanPressure: number | null,
  limits: EdumonAlarmLimits = DEFAULT_EDUMON_ALARM_LIMITS,
  extendedMeasurements?: Pick<MonitorMeasurements, 'systolicPressure' | 'diastolicPressure'>,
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
  if (extendedMeasurements) {
    for (const [parameter, label, value] of [
      ['systolic', 'SYS', extendedMeasurements.systolicPressure],
      ['diastolic', 'DIA', extendedMeasurements.diastolicPressure],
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
    ...(extendedMeasurements ? [
      ...respiratoryAlarms(limits),
      ...temperatureAlarms(effectivePatient.temperatureC, limits),
    ] : []),
    { key: 'vf', label: 'VENTRICULAR FIBRILLATION', active: effectivePatient.rhythm === 'ventricular-fibrillation', priority: 'critical', immediateCritical: true },
    { key: 'asystole', label: 'ASYSTOLE', active: effectivePatient.rhythm === 'asystole', priority: 'critical', immediateCritical: true },
  ]
}
