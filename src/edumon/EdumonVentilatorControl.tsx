import { useEffect, useMemo, useRef, useState } from 'react'
import type { VentilatorMode } from '../simulation/types'
import { InteractiveSettingControls, type InteractiveSettingSpec } from '../components/InteractiveSettingControls'
import { getActionRuntimeSimulationTime } from '../edusim/actions/ActionRuntime'
import { applyEdumonActionPhysiology, currentAirwayObstruction } from './actionPhysiology'
import { projectBronchospasmVentilation } from '../session-v2/adapters/bronchospasm.mjs'
import { resolvedMonitorRespiratorySettings } from './respiratoryPhysiology'
import type { MonitorPatientState, MonitorRespiratorySettings } from './types'
import type { SessionV2RespiratoryRuntime, SessionV2VentilatorChange } from './AnaesthSessionV2Preview'
import { EDUMON_PATIENT_PROFILES } from './patientProfiles'
import { registerSimulationResetHandler } from '../core/simulationReset'
import type { CandidateSetting } from '../session-management/anaesthSnapshot.mjs'
import './edumon-ventilator.css'

export type EdumonVentilatorMode = 'MANUAL' | Exclude<VentilatorMode, 'APRV' | 'BIPAP'>
export type VentilatorSettingKey =
  | 'fio2'
  | 'peep'
  | 'rate'
  | 'ieRatio'
  | 'tidalVolume'
  | 'inspiratoryFlow'
  | 'plateauPercent'
  | 'pressureControl'
  | 'volumeGuaranteePressureLimit'
  | 'pressureSupport'
  | 'terminationSensitivity'
  | 'simvSyncWindowPercent'

type VentilatorState = {
  mode: EdumonVentilatorMode
  rate: number
  tidalVolume: number
  peep: number
  fio2: number
  inspiratoryTime: number
  inspiratoryFlow: number
  plateauPercent: number
  pressureControl: number
  volumeGuaranteePressureLimit: number
  pressureSupport: number
  terminationSensitivity: number
  simvSyncWindowPercent: number
}

type EffectiveVentilation = {
  respiratoryRate: number
  tidalVolumeMl: number
  minuteVentilationLMin: number
  peakPressureCmH2O: number
}

const MODES: Array<{ value: EdumonVentilatorMode; label: string }> = [
  { value: 'MANUAL', label: 'Manual' },
  { value: 'VC-AC', label: 'VC-AC' },
  { value: 'PC-AC', label: 'PC-AC' },
  { value: 'PSV', label: 'PSV' },
  { value: 'SIMV-VC', label: 'SIMV-VC' },
  { value: 'SIMV-PC', label: 'SIMV-PC' },
  { value: 'VG-PC', label: 'VG-PC' },
]

const MIN_IE = 0.5
const MAX_IE = 8
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const cycleTime = (rate: number) => 60 / Math.max(rate, 1)
const isVolumeMandatoryMode = (mode: EdumonVentilatorMode) => mode === 'VC-AC' || mode === 'SIMV-VC'
const isPressureMandatoryMode = (mode: EdumonVentilatorMode) => mode === 'PC-AC' || mode === 'SIMV-PC'
const isSimvMode = (mode: EdumonVentilatorMode) => mode === 'SIMV-VC' || mode === 'SIMV-PC'
const usesTidalVolume = (mode: EdumonVentilatorMode) => isVolumeMandatoryMode(mode) || mode === 'VG-PC'
const hasConventionalMandatoryTiming = (mode: EdumonVentilatorMode) => mode !== 'MANUAL' && mode !== 'PSV'
const ieRatioFrom = (state: VentilatorState) => clamp(cycleTime(state.rate) / Math.max(state.inspiratoryTime, 0.2) - 1, MIN_IE, MAX_IE)

function ventilatorFromRespiratory(respiratory: MonitorRespiratorySettings, current?: VentilatorState): VentilatorState {
  return {
    mode: (respiratory.ventilatorMode ?? current?.mode ?? 'MANUAL') as EdumonVentilatorMode,
    rate: Math.max(5, Math.round(respiratory.ventilatorSetRate ?? respiratory.respiratoryRate ?? current?.rate ?? 12)),
    tidalVolume: Math.max(250, Math.round(respiratory.ventilatorSetTidalVolumeMl ?? respiratory.tidalVolumeMl ?? current?.tidalVolume ?? 500)),
    peep: Math.max(0, Number(respiratory.peepCmH2O ?? current?.peep ?? 5)),
    fio2: Math.max(21, Math.round((respiratory.fio2 ?? 0.21) * 100)),
    inspiratoryTime: Number(respiratory.ventilatorInspiratoryTimeSeconds ?? current?.inspiratoryTime ?? 1),
    inspiratoryFlow: Number(respiratory.ventilatorInspiratoryFlowLMin ?? current?.inspiratoryFlow ?? 30),
    plateauPercent: Number(respiratory.ventilatorPlateauPercent ?? current?.plateauPercent ?? 0),
    pressureControl: Number(respiratory.ventilatorPressureControlCmH2O ?? current?.pressureControl ?? 15),
    volumeGuaranteePressureLimit: Number(respiratory.ventilatorVolumeGuaranteePressureLimitCmH2O ?? current?.volumeGuaranteePressureLimit ?? 40),
    pressureSupport: Number(respiratory.ventilatorPressureSupportCmH2O ?? current?.pressureSupport ?? 10),
    terminationSensitivity: Number(respiratory.ventilatorTerminationSensitivityPercent ?? current?.terminationSensitivity ?? 25),
    simvSyncWindowPercent: Number(respiratory.ventilatorSimvSyncWindowPercent ?? current?.simvSyncWindowPercent ?? 25),
  }
}

function sameVentilator(a: VentilatorState, b: VentilatorState) {
  return a.mode === b.mode
    && Math.abs(a.rate - b.rate) < 0.001
    && Math.abs(a.tidalVolume - b.tidalVolume) < 0.001
    && Math.abs(a.peep - b.peep) < 0.001
    && Math.abs(a.fio2 - b.fio2) < 0.001
    && Math.abs(a.inspiratoryTime - b.inspiratoryTime) < 0.001
    && Math.abs(a.inspiratoryFlow - b.inspiratoryFlow) < 0.001
    && Math.abs(a.plateauPercent - b.plateauPercent) < 0.001
    && Math.abs(a.pressureControl - b.pressureControl) < 0.001
    && Math.abs(a.volumeGuaranteePressureLimit - b.volumeGuaranteePressureLimit) < 0.001
    && Math.abs(a.pressureSupport - b.pressureSupport) < 0.001
    && Math.abs(a.terminationSensitivity - b.terminationSensitivity) < 0.001
    && Math.abs(a.simvSyncWindowPercent - b.simvSyncWindowPercent) < 0.001
}

function deriveEffectiveVentilation(ventilator: VentilatorState, respiratory: MonitorRespiratorySettings): EffectiveVentilation {
  const compliance = Math.max(20, respiratory.complianceMlPerCmH2O)
  const spontaneousRate = clamp(respiratory.spontaneousRespiratoryRate, 0, 40)
  const spontaneousTidalVolume = clamp(respiratory.spontaneousTidalVolumeMl, 0, 1000)

  let respiratoryRate = spontaneousRate
  let tidalVolumeMl = spontaneousTidalVolume
  let peakPressureCmH2O = ventilator.peep + spontaneousTidalVolume / compliance + 4

  if (ventilator.mode === 'PSV') {
    tidalVolumeMl = clamp(ventilator.pressureSupport * compliance * 0.7, 100, 1000)
    peakPressureCmH2O = ventilator.peep + ventilator.pressureSupport
  } else if (ventilator.mode !== 'MANUAL') {
    respiratoryRate = Math.max(ventilator.rate, spontaneousRate)

    if (ventilator.mode === 'PC-AC' || ventilator.mode === 'SIMV-PC') {
      tidalVolumeMl = clamp(ventilator.pressureControl * compliance * 0.7, 100, 1000)
      peakPressureCmH2O = ventilator.peep + ventilator.pressureControl
    } else {
      tidalVolumeMl = ventilator.tidalVolume
      peakPressureCmH2O = ventilator.peep + ventilator.tidalVolume / compliance + 4
      if (ventilator.mode === 'VG-PC') peakPressureCmH2O = Math.min(ventilator.volumeGuaranteePressureLimit, peakPressureCmH2O)
    }
  }

  return {
    respiratoryRate,
    tidalVolumeMl,
    minuteVentilationLMin: respiratoryRate * tidalVolumeMl / 1000,
    peakPressureCmH2O,
  }
}

// Local edits and instructor-approved requests use the same control conversions.
function changeVentilator(ventilator: VentilatorState, key: VentilatorSettingKey, rawValue: number) {
  const next = { ...ventilator }
  if (key === 'ieRatio') next.inspiratoryTime = cycleTime(ventilator.rate) / (1 + clamp(rawValue, MIN_IE, MAX_IE))
  else (next as unknown as Record<VentilatorSettingKey, number>)[key] = rawValue
  if (key === 'rate' && hasConventionalMandatoryTiming(ventilator.mode)) {
    const currentRatio = ieRatioFrom(ventilator)
    next.inspiratoryTime = cycleTime(rawValue) / (1 + currentRatio)
  }
  return next
}

function patientWithVentilator(currentPatient: MonitorPatientState, currentRespiratory: MonitorRespiratorySettings, next: VentilatorState) {
  const effective = deriveEffectiveVentilation(next, currentRespiratory)
  const nextRespiratory: MonitorRespiratorySettings = {
    ...currentRespiratory,
    respiratoryRate: effective.respiratoryRate,
    tidalVolumeMl: effective.tidalVolumeMl,
    ventilatorMode: next.mode,
    ventilatorSetRate: next.rate,
    ventilatorSetTidalVolumeMl: next.tidalVolume,
    ventilatorInspiratoryTimeSeconds: next.inspiratoryTime,
    ventilatorInspiratoryFlowLMin: next.inspiratoryFlow,
    ventilatorPlateauPercent: next.plateauPercent,
    ventilatorPressureControlCmH2O: next.pressureControl,
    ventilatorVolumeGuaranteePressureLimitCmH2O: next.volumeGuaranteePressureLimit,
    ventilatorPressureSupportCmH2O: next.pressureSupport,
    ventilatorTerminationSensitivityPercent: next.terminationSensitivity,
    ventilatorSimvSyncWindowPercent: next.simvSyncWindowPercent,
    peepCmH2O: next.peep,
    fio2: next.fio2 / 100,
  }
  return { ...currentPatient, respiratory: nextRespiratory }
}

export function applyVentilatorRequest(patient: MonitorPatientState, change: CandidateSetting) {
  const respiratory = resolvedMonitorRespiratorySettings(patient)
  const current = ventilatorFromRespiratory(respiratory)
  const next = change.setting === 'mode'
    ? { ...current, mode: change.value }
    : changeVentilator(current, change.setting, change.value)
  return patientWithVentilator(patient, respiratory, next)
}

// Preserve the existing normal pressure estimate. Use the shared projection
// only for the additional resistive load, never to change the set ventilation.
function simulatedPeakPressure(ventilator: VentilatorState, patient: MonitorPatientState, baseline: number) {
  if (!usesTidalVolume(ventilator.mode)) return baseline
  const at = getActionRuntimeSimulationTime()
  if (currentAirwayObstruction(at) <= 0) return baseline
  const resting = resolvedMonitorRespiratorySettings(patient)
  const effective = resolvedMonitorRespiratorySettings(applyEdumonActionPhysiology(patient, at))
  const volume = {
    ...resting, ventilatorMode: 'VC-AC', ventilatorSetTidalVolumeMl: ventilator.tidalVolume,
    ventilatorInspiratoryFlowLMin: ventilator.inspiratoryFlow, peepCmH2O: ventilator.peep,
  }
  const normal = projectBronchospasmVentilation(volume)
  const obstructed = projectBronchospasmVentilation({
    ...volume, expiratoryResistanceCmH2OLs: effective.expiratoryResistanceCmH2OLs,
  })
  const peak = baseline + obstructed.peakAirwayPressureCmH2O - normal.peakAirwayPressureCmH2O
  return ventilator.mode === 'VG-PC' ? Math.min(ventilator.volumeGuaranteePressureLimit, peak) : peak
}

interface EdumonVentilatorControlProps {
  linkedSimulation?: boolean
  patientState: MonitorPatientState
  onPatientStateChange: (state: MonitorPatientState) => void
  // Observe direct user input only, not model updates, resets or incoming snapshots.
  onVentilatorInput?: (change: CandidateSetting) => void
  disabled?: boolean
  v2RespiratoryState?: SessionV2RespiratoryRuntime
  onV2VentilatorChange?: (change: SessionV2VentilatorChange) => void
}

export function EdumonVentilatorControl({ linkedSimulation, patientState, onPatientStateChange, onVentilatorInput, disabled = false, v2RespiratoryState, onV2VentilatorChange }: EdumonVentilatorControlProps) {
  const respiratory = resolvedMonitorRespiratorySettings(patientState)
  const patientRef = useRef(patientState)
  patientRef.current = patientState

  const [ventilator, setVentilator] = useState<VentilatorState>(() => ventilatorFromRespiratory(respiratory))

  useEffect(() => registerSimulationResetHandler(() => {
    if (typeof document !== 'undefined' && document.documentElement.dataset.loppjusimSessionRole === 'candidate') return
    const baseline = EDUMON_PATIENT_PROFILES.Awake
    const nextPatient: MonitorPatientState = {
      ...baseline,
      respiratory: { ...(baseline.respiratory ?? {}) },
      anaestheticGases: { fiSevoPercent: 0 },
      anaestheticPhysiology: { ...(baseline.anaestheticPhysiology ?? {}) },
    }
    patientRef.current = nextPatient
    const nextVentilator = ventilatorFromRespiratory(resolvedMonitorRespiratorySettings(nextPatient))
    setVentilator(nextVentilator)
    onPatientStateChange(nextPatient)
  }), [onPatientStateChange])

  useEffect(() => {
    const next = ventilatorFromRespiratory(respiratory, ventilator)
    if (!sameVentilator(next, ventilator)) setVentilator(next)
  }, [
    respiratory.ventilatorMode,
    respiratory.ventilatorSetRate,
    respiratory.ventilatorSetTidalVolumeMl,
    respiratory.peepCmH2O,
    respiratory.fio2,
    respiratory.ventilatorInspiratoryTimeSeconds,
    respiratory.ventilatorInspiratoryFlowLMin,
    respiratory.ventilatorPlateauPercent,
    respiratory.ventilatorPressureControlCmH2O,
    respiratory.ventilatorVolumeGuaranteePressureLimitCmH2O,
    respiratory.ventilatorPressureSupportCmH2O,
    respiratory.ventilatorTerminationSensitivityPercent,
    respiratory.ventilatorSimvSyncWindowPercent,
  ])

  const currentIeRatio = ieRatioFrom(ventilator)

  const controls = useMemo<Array<InteractiveSettingSpec<VentilatorSettingKey>>>(() => {
    const items: Array<InteractiveSettingSpec<VentilatorSettingKey>> = [
      { key: 'fio2', label: 'FiO₂', value: ventilator.fio2, display: `${Math.round(ventilator.fio2)}`, unit: '%', min: 21, max: 100, step: 1 },
      { key: 'peep', label: 'PEEP', value: ventilator.peep, display: `${Math.round(ventilator.peep)}`, unit: 'cmH₂O', min: 0, max: 20, step: 1 },
    ]

    if (ventilator.mode === 'MANUAL') return items
    if (ventilator.mode !== 'PSV') items.push({ key: 'rate', label: isSimvMode(ventilator.mode) ? 'SIMV RR' : 'RR', value: ventilator.rate, display: `${Math.round(ventilator.rate)}`, unit: '/min', min: 5, max: 40, step: 1 })
    if (usesTidalVolume(ventilator.mode)) items.push({ key: 'tidalVolume', label: ventilator.mode === 'VG-PC' ? 'VT target' : 'VT', value: ventilator.tidalVolume, display: `${Math.round(ventilator.tidalVolume)}`, unit: 'mL', min: 250, max: 800, step: 10 })
    if (hasConventionalMandatoryTiming(ventilator.mode)) items.push({ key: 'ieRatio', label: 'I:E', value: Number(currentIeRatio.toFixed(1)), display: `1:${currentIeRatio.toFixed(1)}`, min: MIN_IE, max: MAX_IE, step: 0.1 })
    if (isVolumeMandatoryMode(ventilator.mode)) {
      items.push(
        { key: 'inspiratoryFlow', label: 'Flow', value: ventilator.inspiratoryFlow, display: `${ventilator.inspiratoryFlow.toFixed(0)}`, unit: 'L/min', min: 10, max: 140, step: 1 },
        { key: 'plateauPercent', label: 'Plateau', value: ventilator.plateauPercent, display: `${ventilator.plateauPercent.toFixed(0)}`, unit: '% Ti', min: 0, max: 20, step: 1 },
      )
    }
    if (isPressureMandatoryMode(ventilator.mode)) items.push({ key: 'pressureControl', label: 'Pinsp', value: ventilator.pressureControl, display: `${ventilator.pressureControl.toFixed(0)}`, unit: 'cmH₂O', min: 5, max: 30, step: 1 })
    if (ventilator.mode === 'VG-PC') items.push({ key: 'volumeGuaranteePressureLimit', label: 'Pmax', value: ventilator.volumeGuaranteePressureLimit, display: `${ventilator.volumeGuaranteePressureLimit.toFixed(0)}`, unit: 'cmH₂O', min: 20, max: 60, step: 1 })
    if (ventilator.mode === 'PSV' || isSimvMode(ventilator.mode)) {
      items.push(
        { key: 'pressureSupport', label: 'PS', value: ventilator.pressureSupport, display: `${ventilator.pressureSupport.toFixed(0)}`, unit: 'cmH₂O', min: 0, max: 25, step: 1 },
        { key: 'terminationSensitivity', label: 'ETS', value: ventilator.terminationSensitivity, display: `${ventilator.terminationSensitivity.toFixed(0)}`, unit: '%', min: 5, max: 80, step: 5 },
      )
    }
    if (isSimvMode(ventilator.mode)) items.push({ key: 'simvSyncWindowPercent', label: 'Sync', value: ventilator.simvSyncWindowPercent, display: `${ventilator.simvSyncWindowPercent.toFixed(0)}`, unit: '%', min: 5, max: 75, step: 5 })
    return items
  }, [currentIeRatio, ventilator])

  const publishRespiratory = (next: VentilatorState) => {
    const currentPatient = patientRef.current
    const currentRespiratory = resolvedMonitorRespiratorySettings(currentPatient)
    onPatientStateChange(patientWithVentilator(currentPatient, currentRespiratory, next))
  }

  useEffect(() => {
    // V2 session is the authority for delivered ventilation and airway
    // pressure. Never let this v1 local control loop overwrite its state.
    if (v2RespiratoryState !== undefined) return
    const effective = deriveEffectiveVentilation(ventilator, respiratory)
    if (
      Math.abs(effective.respiratoryRate - respiratory.respiratoryRate) > 0.001
      || Math.abs(effective.tidalVolumeMl - respiratory.tidalVolumeMl) > 0.001
    ) publishRespiratory(ventilator)
    // Patient spontaneous breathing is intentionally the only external input
    // that changes effective ventilation without the ventilator itself changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [respiratory.spontaneousRespiratoryRate, respiratory.spontaneousTidalVolumeMl, v2RespiratoryState !== undefined])

  const applyValue = (key: VentilatorSettingKey, rawValue: number) => {
    if (disabled || (v2RespiratoryState !== undefined && !onV2VentilatorChange)) return
    const next = changeVentilator(ventilator, key, rawValue)
    if (v2RespiratoryState !== undefined) {
      // Send only validated device-setting commands to the canonical v2 room.
      // Never publish a locally recomputed patient snapshot in v2.
      const changes: Partial<Record<VentilatorSettingKey, { path: string; value: number }>> = {
        fio2: { path: 'fio2', value: next.fio2 / 100 },
        peep: { path: 'peepCmH2O', value: next.peep },
        rate: { path: 'ventilatorSetRate', value: next.rate },
        tidalVolume: { path: 'ventilatorSetTidalVolumeMl', value: next.tidalVolume },
        ieRatio: { path: 'ventilatorInspiratoryTimeSeconds', value: next.inspiratoryTime },
        inspiratoryFlow: { path: 'ventilatorInspiratoryFlowLMin', value: next.inspiratoryFlow },
        plateauPercent: { path: 'ventilatorPlateauPercent', value: next.plateauPercent },
        pressureControl: { path: 'ventilatorPressureControlCmH2O', value: next.pressureControl },
        volumeGuaranteePressureLimit: { path: 'ventilatorVolumeGuaranteePressureLimitCmH2O', value: next.volumeGuaranteePressureLimit },
        pressureSupport: { path: 'ventilatorPressureSupportCmH2O', value: next.pressureSupport },
        terminationSensitivity: { path: 'ventilatorTerminationSensitivityPercent', value: next.terminationSensitivity },
        simvSyncWindowPercent: { path: 'ventilatorSimvSyncWindowPercent', value: next.simvSyncWindowPercent },
      }
      const setting = changes[key]
      if (setting) onV2VentilatorChange?.({ type: 'setting', ...setting })
      if (key === 'rate' && hasConventionalMandatoryTiming(ventilator.mode))
        onV2VentilatorChange?.({ type: 'setting', path: 'ventilatorInspiratoryTimeSeconds', value: next.inspiratoryTime })
      return
    }
    setVentilator(next)
    publishRespiratory(next)
    onVentilatorInput?.({ setting: key, value: rawValue })
  }

  const selectMode = (mode: EdumonVentilatorMode) => {
    if (disabled || (v2RespiratoryState !== undefined && !onV2VentilatorChange)) return
    if (v2RespiratoryState !== undefined) {
      onV2VentilatorChange?.({ type: 'mode', mode })
      return
    }
    const next = { ...ventilator, mode }
    setVentilator(next)
    publishRespiratory(next)
    onVentilatorInput?.({ setting: 'mode', value: mode })
  }

  const monitoring = useMemo(
    () => deriveEffectiveVentilation(ventilator, respiratory),
    [respiratory.complianceMlPerCmH2O, respiratory.spontaneousRespiratoryRate, respiratory.spontaneousTidalVolumeMl, ventilator],
  )

  const displayedRate = v2RespiratoryState === undefined ? monitoring.respiratoryRate : v2RespiratoryState.respiratoryRate
  const displayedVt = v2RespiratoryState === undefined ? monitoring.tidalVolumeMl : v2RespiratoryState.tidalVolumeMl
  const displayedMinVent = displayedRate == null || displayedVt == null ? null : displayedRate * displayedVt / 1000
  const displayedPeakPressure = v2RespiratoryState !== undefined ? v2RespiratoryState.peakAirwayPressureCmH2O
    : linkedSimulation ? simulatedPeakPressure(ventilator, patientState, monitoring.peakPressureCmH2O)
    : monitoring.peakPressureCmH2O

  return (
    <section className="edumon-ventilator-row" aria-label="Ventilator settings and monitoring">
      <div className="edumon-ventilator-controls">
        <label className="edumon-ventilator-mode" title={disabled ? 'Ventilator controls locked' : 'Change ventilation mode'}>
          <span>VENT MODE</span>
          <select disabled={disabled || (v2RespiratoryState !== undefined && !onV2VentilatorChange)} value={ventilator.mode} onChange={(event) => selectMode(event.target.value as EdumonVentilatorMode)} aria-label="Ventilation mode">
            {MODES.map((mode) => <option key={mode.value} value={mode.value}>{mode.label}</option>)}
          </select>
        </label>

        <InteractiveSettingControls
          controls={controls}
          onChange={applyValue}
          overlayTargetSelector=".edumon-monitor-body"
          disabled={disabled || (v2RespiratoryState !== undefined && !onV2VentilatorChange)}
          className="edumon-ventilator-settings"
          ariaLabel="Ventilator settings"
        />
      </div>

      <div className="edumon-ventilator-monitor" aria-label="Ventilator monitored values">
        <div><span>Resp Rate</span><strong>{displayedRate == null ? '—' : Math.round(displayedRate)}</strong><small>/min</small></div>
        <div><span>TV</span><strong>{displayedVt == null ? '—' : Math.round(displayedVt)}</strong><small>mL</small></div>
        <div><span>Min Vent</span><strong>{displayedMinVent == null ? '—' : displayedMinVent.toFixed(1)}</strong><small>L/min</small></div>
        <div><span>Peak Press</span><strong>{displayedPeakPressure == null ? '—' : Math.round(displayedPeakPressure)}</strong><small>cmH₂O</small></div>
      </div>
    </section>
  )
}
