import { validRamp } from '../core/transitionRecovery.mjs'

// Transport only. Do not copy action runtime, alarms, waveform history or scores.
const fields = {
  heartRate: 'number', rhythm: ['sinus', 'sinus-bradycardia', 'sinus-tachycardia', 'atrial-flutter',
    'atrial-fibrillation', 'svt', 'ventricular-tachycardia', 'ventricular-fibrillation', 'asystole'],
  ecgMorphology: ['nil', 'ischaemia', 'infarction', 'hyperkalaemia'], morphologySeverity: 'number',
  systolicPressure: 'number', diastolicPressure: 'number', spo2: 'number', peripheralPerfusion: 'number',
  temperatureC: 'number',
  respiratory: {
    respiratoryRate: 'number', tidalVolumeMl: 'number', spontaneousRespiratoryRate: 'number',
    spontaneousTidalVolumeMl: 'number', ventilatorMode: ['MANUAL', 'VC-AC', 'PC-AC', 'PSV', 'SIMV-VC', 'SIMV-PC', 'VG-PC'],
    ventilatorSetRate: 'number', ventilatorSetTidalVolumeMl: 'number', ventilatorInspiratoryTimeSeconds: 'number',
    ventilatorInspiratoryFlowLMin: 'number', ventilatorPlateauPercent: 'number', ventilatorPressureControlCmH2O: 'number',
    ventilatorVolumeGuaranteePressureLimitCmH2O: 'number', ventilatorPressureSupportCmH2O: 'number',
    ventilatorTerminationSensitivityPercent: 'number', ventilatorSimvSyncWindowPercent: 'number',
    vdVt: 'number', deadSpaceMl: 'number', fio2: 'number', peepCmH2O: 'number', complianceMlPerCmH2O: 'number',
    expiratoryResistanceCmH2OLs: 'number', frcMl: 'number', shuntFraction: 'number', maxSpO2: 'number',
    oxygenConsumptionMlMin: 'number', co2ProductionMlMin: 'number', sex: ['male', 'female'], heightCm: 'number',
  },
  anaestheticGases: { fiSevoPercent: 'number' },
  anaestheticPhysiology: {
    anaestheticSensitivity: 'number', anaestheticResponse: 'number', depthOfAnaesthesia: [1, 2, 3, 4, 5],
    responseBaseline: { heartRate: 'number', systolicPressure: 'number', diastolicPressure: 'number', spontaneousRespiratoryRate: 'number' },
  },
}

function matches(value, shape) {
  if (shape === 'number') return Number.isFinite(value)
  if (Array.isArray(shape)) return shape.includes(value)
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => Object.hasOwn(shape, key) && matches(value[key], shape[key]))
}

const vitalKeys = ['heartRate', 'systolicPressure', 'diastolicPressure', 'rhythm', 'spo2', 'peripheralPerfusion']
const vitalShape = Object.fromEntries(vitalKeys.map(k => [k, fields[k]]))
export function vitalInputs(patient) {
  return Object.fromEntries(vitalKeys.map(k => [k, patient[k]]))
}
export function validMonitorPatient(value) {
  return matches(value, fields) && vitalKeys.every(key => Object.hasOwn(value, key))
}
export function validVitals(value) {
  return matches(value, vitalShape) && vitalKeys.every(key => Object.hasOwn(value, key))
}

// Only numeric patient leaves can be interpolated. The target is already
// validated in the snapshot; never accept arbitrary paths or a second target.
function validScenarioRamp(ramp, patient) {
  if (!ramp || typeof ramp !== 'object' || Object.keys(ramp).length !== 2 ||
      !Number.isFinite(ramp.start) || ramp.start < 0 ||
      !Array.isArray(ramp.tracks) || !ramp.tracks.length || ramp.tracks.length > 64) return false
  const paths = new Set()
  for (const track of ramp.tracks) {
    if (!track || typeof track !== 'object' || Object.keys(track).length !== 3 ||
        typeof track.path !== 'string' || paths.has(track.path) ||
        !Number.isFinite(track.from) || !Number.isFinite(track.duration) ||
        track.duration <= 0 || !Number.isFinite(ramp.start + track.duration)) return false
    const parts = track.path.split('.')
    if (parts.length > 2) return false
    let shape = fields
    let target = patient
    for (const part of parts) {
      if (!shape || typeof shape !== 'object' || Array.isArray(shape) || !Object.hasOwn(shape, part) ||
          !target || !Object.hasOwn(target, part)) return false
      shape = shape[part]
      target = target[part]
    }
    if ((shape !== 'number' && track.path !== 'anaestheticPhysiology.depthOfAnaesthesia') ||
        !Number.isFinite(target - track.from)) return false
    paths.add(track.path)
  }
  return true
}

export function validSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { scenarioRamp, ...settings } = value
  if (!matches(settings, { patient: fields, ramp: { from: vitalShape, start: 'number', duration: 'number' },
    paused: [true, false], speed: [0.5, 1, 1.5, 2, 4], transition: [0, 5, 10, 30, 60] })) return false
  if (scenarioRamp !== undefined && (value.ramp !== undefined || !validScenarioRamp(scenarioRamp, value.patient))) return false
  if (value.ramp !== undefined && (!validRamp(value.ramp, validVitals) ||
      ![5, 10, 30, 60].includes(value.ramp.duration) || !value.transition)) return false
  return ['paused', 'speed', 'transition', 'patient'].every(k => Object.hasOwn(value, k)) &&
    vitalKeys.every(k => Object.hasOwn(value.patient, k))
}

// Only controls exposed by the active Anaesth ventilator mode are writable.
// Bounds use the units of the control, not the underlying patient model.
const mandatory = ['VC-AC', 'PC-AC', 'SIMV-VC', 'SIMV-PC', 'VG-PC']
const volume = ['VC-AC', 'SIMV-VC']
const support = ['PSV', 'SIMV-VC', 'SIMV-PC']
const settings = {
  fio2: [21, 100, 1, 'fio2'],
  peep: [0, 20, 1, 'peepCmH2O'],
  rate: [5, 40, 1, 'ventilatorSetRate', mandatory],
  tidalVolume: [250, 800, 10, 'ventilatorSetTidalVolumeMl', [...volume, 'VG-PC']],
  ieRatio: [0.5, 8, 0.1, 'ventilatorInspiratoryTimeSeconds', mandatory],
  inspiratoryFlow: [10, 140, 1, 'ventilatorInspiratoryFlowLMin', volume],
  plateauPercent: [0, 20, 1, 'ventilatorPlateauPercent', volume],
  pressureControl: [5, 30, 1, 'ventilatorPressureControlCmH2O', ['PC-AC', 'SIMV-PC']],
  volumeGuaranteePressureLimit: [20, 60, 1, 'ventilatorVolumeGuaranteePressureLimitCmH2O', ['VG-PC']],
  pressureSupport: [0, 25, 1, 'ventilatorPressureSupportCmH2O', support],
  terminationSensitivity: [5, 80, 5, 'ventilatorTerminationSensitivityPercent', support],
  simvSyncWindowPercent: [5, 75, 5, 'ventilatorSimvSyncWindowPercent', ['SIMV-VC', 'SIMV-PC']],
}

export function validSetting(change, snapshot) {
  if (!change || typeof change !== 'object' || Array.isArray(change) ||
    Object.keys(change).length !== 2 || !Object.hasOwn(change, 'value') || !Object.hasOwn(change, 'setting')) return false
  const { setting, value } = change
  if (setting === 'fiSevo') return Number.isFinite(value) && value >= 0 && value <= 8 && Number.isInteger(value * 10)
  if (setting === 'mode') return fields.respiratory.ventilatorMode.includes(value)
  if (typeof setting !== 'string' || !Object.hasOwn(settings, setting) || !Number.isFinite(value)) return false
  const [min, max, step, , modes] = settings[setting]
  return value >= min && value <= max && Number.isInteger(value * 10) && (value * 10) % (step * 10) === 0 &&
    (!modes || modes.includes(snapshot?.patient.respiratory?.ventilatorMode))
}

export function withFiSevo(patient, value) {
  return { ...patient, anaestheticGases: { ...patient.anaestheticGases, fiSevoPercent: value } }
}

export function isFiSevoOnlyChange(previous, next) {
  const value = next.anaestheticGases?.fiSevoPercent ?? 0
  return (previous.anaestheticGases?.fiSevoPercent ?? 0) !== value &&
    JSON.stringify(withFiSevo(previous, value)) === JSON.stringify(next)
}

// Attribute only the accepted control, not unrelated changes coalesced in
// the same instructor snapshot. Derived ventilation is not another gesture.
export function settingPath(setting) {
  if (setting === 'fiSevo') return 'patient.anaestheticGases.fiSevoPercent'
  return 'patient.respiratory.' + (setting === 'mode' ? 'ventilatorMode' : settings[setting][3])
}

export function settingValue(snapshot, setting) {
  if (setting === 'fiSevo') return snapshot.patient.anaestheticGases?.fiSevoPercent ?? 0
  const respiratory = snapshot.patient.respiratory
  if (setting === 'mode') return respiratory?.ventilatorMode ?? 'MANUAL'
  if (setting === 'fio2') return Math.round((respiratory?.fio2 ?? 0.21) * 100)
  if (setting === 'peep') return respiratory?.peepCmH2O ?? 0
  if (setting === 'ieRatio') {
    const ratio = 60 / respiratory.ventilatorSetRate / Math.max(0.2, respiratory.ventilatorInspiratoryTimeSeconds) - 1
    return Number(Math.max(0.5, Math.min(8, ratio)).toFixed(1))
  }
  return respiratory?.[settings[setting][3]]
}
