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

export function validSnapshot(value) {
  if (!value || !matches(value, { patient: fields, paused: [true, false], speed: [0.5, 1, 1.5, 2, 4], transition: [0, 5, 10, 30, 60] })) return false
  return ['paused', 'speed', 'transition', 'patient'].every(k => Object.hasOwn(value, k)) &&
    ['heartRate', 'systolicPressure', 'diastolicPressure', 'rhythm', 'spo2', 'peripheralPerfusion'].every(k => Object.hasOwn(value.patient, k))
}
