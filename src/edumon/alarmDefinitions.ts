import { monitorAlarms } from '../alarms/alarmConfig'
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
    { ...monitorAlarms.etco2Low, eligible, active: () => outside(etco2(), limits.etco2Low, 'low') },
    { ...monitorAlarms.etco2High, eligible, active: () => outside(etco2(), limits.etco2High, 'high') },
    { ...monitorAlarms.respiratoryRateLow, eligible, active: () => outside(rate(), limits.respiratoryRateLow, 'low', true) },
    { ...monitorAlarms.respiratoryRateHigh, eligible, active: () => outside(rate(), limits.respiratoryRateHigh, 'high', true) },
  ]
}

function temperatureAlarms(temperature: number | undefined, limits: EdumonAlarmLimits): SharedAlarmEvaluation[] {
  const eligible = () => isEdumonAlarmParameterDisplayed('temperature')
  // Use the effective model value, never the display's 37 °C fallback.
  return [
    { ...monitorAlarms.temperatureLow, eligible, active: outside(temperature, limits.temperatureLow, 'low') },
    { ...monitorAlarms.temperatureHigh, eligible, active: outside(temperature, limits.temperatureHigh, 'high') },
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
      const cuffKey = label === 'SYS' ? 'nibpSYS' : 'nibpDIA'
      pressures.push(
        { ...monitorAlarms[low], active: outside(value, limits[low], 'low'), eligible: invasiveBloodPressureDisplayed },
        { ...monitorAlarms[high], active: outside(value, limits[high], 'high'), eligible: invasiveBloodPressureDisplayed },
        { ...monitorAlarms[`${cuffKey}Low`], active: cuff(parameter, low, 'low') },
        { ...monitorAlarms[`${cuffKey}High`], active: cuff(parameter, high, 'high') },
      )
    }
  }

  return [
    { ...monitorAlarms.heartRateLow, active: organisedRhythm && effectivePatient.heartRate < limits.heartRateLow },
    { ...monitorAlarms.heartRateHigh, active: organisedRhythm && effectivePatient.heartRate > limits.heartRateHigh },
    ...pressures,
    { ...monitorAlarms.mapLow, active: outside(meanPressure, limits.mapLow, 'low'), eligible: invasiveBloodPressureDisplayed },
    { ...monitorAlarms.mapHigh, active: outside(meanPressure, limits.mapHigh, 'high'), eligible: invasiveBloodPressureDisplayed },
    { ...monitorAlarms.nibpMapLow, active: cuff('mean', 'mapLow', 'low') },
    { ...monitorAlarms.nibpMapHigh, active: cuff('mean', 'mapHigh', 'high') },
    { ...monitorAlarms.spo2Low, active: physiologicalSpo2 < limits.spo2Low },
    { ...monitorAlarms.spo2High, active: physiologicalSpo2 > limits.spo2High },
    ...(extendedMeasurements ? [
      ...respiratoryAlarms(limits),
      ...temperatureAlarms(effectivePatient.temperatureC, limits),
    ] : []),
    { ...monitorAlarms.vf, active: effectivePatient.rhythm === 'ventricular-fibrillation' },
    { ...monitorAlarms.asystole, active: effectivePatient.rhythm === 'asystole' },
  ]
}
