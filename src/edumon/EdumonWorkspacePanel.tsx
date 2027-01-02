import { useEffect, useMemo, useState, type ReactNode, type MutableRefObject } from 'react'
import { DEFAULT_MONITOR_RESPIRATORY_SETTINGS, type AnaestheticDepth, type MonitorPatientState, type MonitorRespiratorySettings } from './types'
import { applyAnaestheticDepthEffects, effectiveAnaestheticDepth, resolvedAnaestheticPhysiology } from './anaestheticPhysiology'
import { applyEdumonActionPhysiology } from './actionPhysiology'
import { getActionRuntimeSimulationTime, supersedeActionTarget } from '../edusim/actions/ActionRuntime'
import { ECG_MORPHOLOGIES, ECG_MORPHOLOGY_LABELS, RHYTHM_LABELS, RHYTHMS } from './monitorEngine'
import type { TeachingHostAdapter, TeachingRole } from '../teaching/types'
import { EdumonTeachingLibraries } from './EdumonTeachingLibraries'
import { EdumonNibpControl } from './EdumonNibpControl'
import { EdumonCapnographySurface } from './EdumonCapnographySurface'
import { EdumonBisTrend } from './EdumonBisTrend'
import type { BisSource } from './bisRecovery'
import { EdumonTemperatureSurface } from './EdumonTemperatureSurface'
import { EdumonAnaGasControl, type SimulationFiSevo } from './EdumonAnaGasControl'
import type { SessionV2MonitorRuntime, SessionV2RespiratoryRuntime, SessionV2VentilatorChange } from './AnaesthSessionV2Preview'
import { EdumonVentilatorControl } from './EdumonVentilatorControl'
import { useSimulationWorkspaceView } from '../components/SimulationWorkspaceShell'
import type { SimulationActions } from '../session-management/useAnaesthConnection'
import type { ClinicalTarget } from '../session-management/clinicalTypes'
import { EdumonActionsPanel } from './EdumonActionsPanel'
import { SimulationControlFramework, type SimulationControlProfileDefinition, type SimulationControlTabDefinition } from '../components/SimulationControlFramework'
import { SimulationTransitionTimeControl } from '../components/SimulationTransitionTimeControl'
import { setPatientEyeAppearance } from '../components/PatientEyeIndicator'
import { EDUMON_PATIENT_PROFILES } from './patientProfiles'
import { EDUMON_PROFILE_KEYS } from '../profiles/builtinProfiles'
import { useProductProfiles } from '../profiles/useProductProfiles'
import './edumon-rhythm-control.css'

export type EdumonControlTab = 'actions' | 'patient' | 'physio' | 'teaching'
interface EdumonWorkspacePanelProps {
  patientState: MonitorPatientState
  /** Device edits must preserve the linked target, not publish ramp readings. */
  devicePatientState?: MonitorPatientState
  /** Selected settings, separate from the effective patient used by the monitor. */
  patientTargets?: {
    value: MonitorPatientState
    set: (update: (previous: MonitorPatientState) => MonitorPatientState) => void
  }
  onPatientStateChange: (state: MonitorPatientState) => void
  transitionSeconds: number
  onTransitionSecondsChange: (seconds: number) => void
  teachingHost: TeachingHostAdapter
  actionsOnly?: boolean
  autoDepth: MutableRefObject<AnaestheticDepth | null>
  bisSource?: BisSource
  localRecoveryTime?: number
  configuredDisplay?: boolean
  simulation?: SimulationActions
  simulationFiSevo?: SimulationFiSevo
  teachingRole?: TeachingRole
  teachingSessionId?: string | null
  candidateCount?: number
  patientControlsLocked?: boolean
  deviceControlsLocked?: boolean
  /** Present only in experimental Session v2: canonical EtSevo, null until snapshot. */
  v2VolatileState?: { etSevoPercent: number | null }
  v2MonitorState?: SessionV2MonitorRuntime
  v2RespiratoryState?: SessionV2RespiratoryRuntime
  onV2VentilatorChange?: (change: SessionV2VentilatorChange) => void
  onV2NibpMeasure?: () => void
  nibpTimeMs?: number
  v2NibpReading?: { systolic: number; diastolic: number; mean: number; measuredAtSimulationTime: number } | null
  onV2TofMeasure?: () => void
  sessionPanel?: ReactNode
  meanPressure: number | null
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export function EdumonWorkspacePanel({
  patientState,
  devicePatientState = patientState,
  patientTargets,
  onPatientStateChange,
  transitionSeconds,
  onTransitionSecondsChange,
  teachingHost,
  actionsOnly = false,
  autoDepth,
  bisSource,
  localRecoveryTime,
  simulation,
  configuredDisplay,
  simulationFiSevo,
  teachingRole = 'standalone',
  teachingSessionId = null,
  candidateCount = 0,
  patientControlsLocked = false,
  deviceControlsLocked = false,
  v2VolatileState,
  v2MonitorState,
  v2RespiratoryState,
  onV2VentilatorChange,
  onV2NibpMeasure,
  nibpTimeMs = 0,
  v2NibpReading,
  onV2TofMeasure,
  sessionPanel,
}: EdumonWorkspacePanelProps) {
  const view = useSimulationWorkspaceView()
  const [tab, setTab] = useState<EdumonControlTab>('patient')
  const [profile, setProfile] = useState<string>('Awake')
  const profileProduct = teachingHost.appId.toLowerCase().includes('icu') ? 'icu' as const : 'anaesth' as const
  const { rows: savedProfiles } = useProductProfiles<MonitorPatientState>(profileProduct)
  const resolvedProfiles = useMemo<Record<string, MonitorPatientState>>(() => {
    const result: Record<string, MonitorPatientState> = { ...EDUMON_PATIENT_PROFILES }
    for (const [name, baseKey] of Object.entries(EDUMON_PROFILE_KEYS)) {
      const override = savedProfiles.find((row) => row.base_key === baseKey)
      if (override) result[name] = { ...result[name], ...override.values }
    }
    const customProfileNames = new Set<string>()
    for (const row of savedProfiles.filter((candidate) => !candidate.base_key)) {
      if (customProfileNames.has(row.name)) continue
      result[row.name] = row.values
      customProfileNames.add(row.name)
    }
    return result
  }, [savedProfiles])
  const [pressuresCoupled, setPressuresCoupled] = useState(false)
  const [showInvasiveBloodPressure, setShowInvasiveBloodPressure] = useState(true)
  const [displayedAnaestheticDepth, setDisplayedAnaestheticDepth] = useState<AnaestheticDepth>(
    () => effectiveAnaestheticDepth(patientState, getActionRuntimeSimulationTime()),
  )
  const respiratory: MonitorRespiratorySettings = {
    ...DEFAULT_MONITOR_RESPIRATORY_SETTINGS,
    ...(patientState.respiratory ?? {}),
  }
  const modelledPatientState = applyEdumonActionPhysiology(patientState, getActionRuntimeSimulationTime())
  const modelledRespiratory: MonitorRespiratorySettings = {
    ...DEFAULT_MONITOR_RESPIRATORY_SETTINGS,
    ...(modelledPatientState.respiratory ?? {}),
  }
  const anaestheticPhysiology = resolvedAnaestheticPhysiology(patientState)

  useEffect(() => {
    const root = document.documentElement
    root.setAttribute('data-edumon-invasive-bp-visible', showInvasiveBloodPressure ? 'true' : 'false')
    return () => root.removeAttribute('data-edumon-invasive-bp-visible')
  }, [showInvasiveBloodPressure])

  useEffect(() => {
    if (teachingHost.appId !== 'anaesth') {
      setPatientEyeAppearance({ eyelidState: 'open' })
      return
    }

    const syncEffectiveDepth = () => {
      const nextDepth = effectiveAnaestheticDepth(patientState, getActionRuntimeSimulationTime())
      setDisplayedAnaestheticDepth((currentDepth) => currentDepth === nextDepth ? currentDepth : nextDepth)
      setPatientEyeAppearance({
        eyelidState: nextDepth >= 5 ? 'open' : nextDepth === 4 ? 'half' : 'closed',
      })
    }

    syncEffectiveDepth()
    const timer = window.setInterval(syncEffectiveDepth, 100)
    return () => window.clearInterval(timer)
  }, [patientState, teachingHost.appId, localRecoveryTime])

  const override = (target: ClinicalTarget) => {
    if (simulation) simulation.send({ op: 'override', target })
    else supersedeActionTarget(target)
  }

  const applyProfile = (nextProfile: string) => {
    if (patientControlsLocked) return
    const values = resolvedProfiles[nextProfile]
    if (!values) return
    setProfile(nextProfile)
    override('haemodynamics.heartRate')
    override('haemodynamics.meanArterialPressure')
    onPatientStateChange({
      ...patientState,
      ...values,
      respiratory: {
        ...(patientState.respiratory ?? {}),
        ...(values.respiratory ?? {}),
      },
      anaestheticGases: patientState.anaestheticGases,
      anaestheticPhysiology: {
        ...(patientState.anaestheticPhysiology ?? {}),
        ...(values.anaestheticPhysiology ?? {}),
      },
    })
  }

  const updateRhythm = (rhythm: MonitorPatientState['rhythm']) => {
    if (patientControlsLocked) return
    let heartRate = modelledPatientState.heartRate
    if (rhythm === 'sinus-bradycardia' && heartRate >= 60) heartRate = 48
    if (rhythm === 'sinus-tachycardia' && heartRate <= 100) heartRate = 125
    if (rhythm === 'svt' && heartRate < 140) heartRate = 180
    if (rhythm === 'ventricular-tachycardia' && heartRate < 110) heartRate = 160
    if (rhythm === 'sinus' && (heartRate < 60 || heartRate > 100)) heartRate = 78
    override('haemodynamics.heartRate')
    updatePatient({ rhythm, heartRate })
  }

  // Merge against the latest target even when several inputs arrive in one render.
  const updateTarget = (update: (previous: MonitorPatientState) => MonitorPatientState) => {
    if (patientTargets) patientTargets.set(update)
    else onPatientStateChange(update(patientState))
  }

  const updatePatient = (patch: Partial<MonitorPatientState>) => {
    if (patientControlsLocked) return
    updateTarget(previous => {
      const next = { ...previous, ...patch }
      if (next.systolicPressure <= next.diastolicPressure) {
        next.systolicPressure = Math.min(220, next.diastolicPressure + 1)
      }
      return next
    })
  }

  const updateRespiratory = (patch: Partial<MonitorRespiratorySettings>) => {
    if (patientControlsLocked) return
    const nextRespiratory = { ...respiratory, ...patch }
    onPatientStateChange({ ...patientState, respiratory: nextRespiratory })
  }

  // Use the selected state for Anaesth targets, independent of session mode.
  const selected = patientTargets?.value
  const sliderHeartRate = selected?.heartRate ?? modelledPatientState.heartRate
  const pressureTargets = selected ?? modelledPatientState
  const patientSettings = selected ?? patientState
  const updateHeartRate = (value: number) => {
    if (patientControlsLocked) return
    const desired = clamp(value, 30, 220)
    override('haemodynamics.heartRate')
    updatePatient({ heartRate: desired })
  }

  const updateModelledRespiratoryRate = (value: number) => {
    if (patientControlsLocked) return
    const desired = clamp(value, 0, 40)
    override('respiration.drive')
    updateRespiratory({
      spontaneousRespiratoryRate: desired,
      respiratoryRate: respiratory.ventilatorMode === 'MANUAL' || respiratory.ventilatorMode === 'PSV' ? desired : respiratory.respiratoryRate,
    })
  }

  const updateAnaestheticSensitivity = (value: number) => {
    if (patientControlsLocked) return
    onPatientStateChange({
      ...patientState,
      anaestheticPhysiology: {
        ...anaestheticPhysiology,
        anaestheticSensitivity: clamp(value, -1, 1),
      },
    })
  }

  const updateAnaestheticDepth = (value: number) => {
    if (patientControlsLocked) return
    const depth = clamp(Math.round(value), 1, 5) as AnaestheticDepth
    onPatientStateChange(applyAnaestheticDepthEffects(patientState, depth, anaestheticPhysiology.anaestheticResponse))
  }

  const updateSystolicPressure = (value: number) => {
    if (patientControlsLocked) return
    const desired = clamp(value, 40, 220)
    override('haemodynamics.meanArterialPressure')
    updateTarget(previous => {
      const base = patientTargets ? previous : modelledPatientState
      const diastolicPressure = pressuresCoupled
        ? clamp(base.diastolicPressure + (desired - base.systolicPressure) * 0.3, 20, 140)
        : base.diastolicPressure
      const systolicPressure = clamp(desired, diastolicPressure + 1, 220)
      return { ...previous, systolicPressure, diastolicPressure }
    })
  }

  const updateDiastolicPressure = (value: number) => {
    if (patientControlsLocked) return
    const desired = clamp(value, 20, 140)
    override('haemodynamics.meanArterialPressure')
    updateTarget(previous => {
      const base = patientTargets ? previous : modelledPatientState
      const systolicPressure = pressuresCoupled
        ? clamp(base.systolicPressure + (desired - base.diastolicPressure) * 0.3, 40, 220)
        : base.systolicPressure
      const diastolicPressure = clamp(desired, 20, systolicPressure - 1)
      return { ...previous, systolicPressure, diastolicPressure }
    })
  }

  const morphology = patientState.ecgMorphology ?? 'nil'
  const morphologySeverity = patientState.morphologySeverity ?? 50
  const temperatureC = patientSettings.temperatureC ?? 37

  const profiles: Array<SimulationControlProfileDefinition<string>> = Object.keys(resolvedProfiles).map((candidate) => ({
    id: candidate,
    label: candidate,
    active: profile === candidate,
    disabled: patientControlsLocked,
    className: profile === candidate ? 'profile-selected' : '',
    title: patientControlsLocked ? 'Patient profile controlled by instructor' : `Apply ${candidate} profile`,
    onSelect: applyProfile,
  }))

  const tabs: Array<SimulationControlTabDefinition<EdumonControlTab>> = [
    { id: 'actions', label: 'ACTIONS', content: <EdumonActionsPanel configuredDisplay={configuredDisplay} role={teachingRole} simulation={simulation} /> },
    {
      id: 'patient',
      label: 'PATIENT',
      locked: patientControlsLocked,
      content: (
        <section className="control-section edumon-patient-controls">
          <div className="control-section-title"><h2>Patient</h2><span className="edumon-profile-badge">{patientControlsLocked ? 'Instructor controlled' : profile}</span></div>
          <div className="patient-transition-control">
            <SimulationTransitionTimeControl value={transitionSeconds} onChange={onTransitionSecondsChange} disabled={patientControlsLocked} showValue={false} />
          </div>
          <label className="edumon-select-control edumon-signal-control edumon-signal-ecg">
            <span>Rhythm <b>{RHYTHM_LABELS[patientState.rhythm]}</b></span>
            <select disabled={patientControlsLocked} value={patientState.rhythm} onChange={(event) => updateRhythm(event.target.value as MonitorPatientState['rhythm'])}>
              {RHYTHMS.map((rhythm) => <option key={rhythm} value={rhythm}>{RHYTHM_LABELS[rhythm]}</option>)}
            </select>
          </label>
          <label className="edumon-select-control edumon-signal-control edumon-signal-ecg">
            <span>Morphology <b>{ECG_MORPHOLOGY_LABELS[morphology]}</b></span>
            <select disabled={patientControlsLocked} value={morphology} onChange={(event) => updatePatient({ ecgMorphology: event.target.value as MonitorPatientState['ecgMorphology'] })}>
              {ECG_MORPHOLOGIES.map((candidate) => <option key={candidate} value={candidate}>{ECG_MORPHOLOGY_LABELS[candidate]}</option>)}
            </select>
          </label>
          {morphology !== 'nil' && (
            <label className="edumon-morphology-severity edumon-signal-control edumon-signal-ecg">
              <span>Severity <b>{Math.round(morphologySeverity)}%</b></span>
              <input disabled={patientControlsLocked} type="range" min="0" max="100" step="1" value={morphologySeverity} onChange={(event) => updatePatient({ morphologySeverity: Number(event.target.value) })} />
            </label>
          )}
          <label className="edumon-signal-control edumon-signal-ecg"><span>Heart rate <b>{Math.round(sliderHeartRate)}</b></span><input disabled={patientControlsLocked} type="range" min="30" max="220" step="1" value={clamp(sliderHeartRate, 30, 220)} onChange={(event) => updateHeartRate(Number(event.target.value))} /></label>
          <div className="edumon-art-options" aria-label="Arterial pressure options">
            <label className="edumon-inline-checkbox edumon-signal-control edumon-signal-art">
              <input disabled={patientControlsLocked} type="checkbox" checked={pressuresCoupled} onChange={(event) => setPressuresCoupled(event.target.checked)} />
              <span>Couple pressures</span>
            </label>
            <label className="edumon-inline-checkbox edumon-signal-control edumon-signal-art">
              <input disabled={patientControlsLocked} type="checkbox" checked={showInvasiveBloodPressure} onChange={(event) => setShowInvasiveBloodPressure(event.target.checked)} />
              <span>Show invasive blood pressure</span>
            </label>
          </div>
          <label className="edumon-signal-control edumon-signal-art"><span>Systolic pressure <b>{Math.round(pressureTargets.systolicPressure)}</b></span><input disabled={patientControlsLocked} type="range" min="40" max="220" step="1" value={clamp(pressureTargets.systolicPressure, 40, 220)} onChange={(event) => updateSystolicPressure(Number(event.target.value))} /></label>
          <label className="edumon-signal-control edumon-signal-art"><span>Diastolic pressure <b>{Math.round(pressureTargets.diastolicPressure)}</b></span><input disabled={patientControlsLocked} type="range" min="20" max="140" step="1" value={clamp(pressureTargets.diastolicPressure, 20, 140)} onChange={(event) => updateDiastolicPressure(Number(event.target.value))} /></label>
          <label className="edumon-signal-control edumon-signal-spo2"><span>SpO₂ ceiling <b>{Math.round(patientSettings.spo2)}%</b></span><input disabled={patientControlsLocked} type="range" min="50" max="100" step="1" value={patientSettings.spo2} onChange={(event) => updatePatient({ spo2: Number(event.target.value) })} /></label>
          <label className="edumon-signal-control edumon-signal-spo2"><span>Peripheral perfusion <b>{patientSettings.peripheralPerfusion.toFixed(1)}</b></span><input disabled={patientControlsLocked} type="range" min="0" max="1" step="0.1" value={patientSettings.peripheralPerfusion} onChange={(event) => updatePatient({ peripheralPerfusion: Number(event.target.value) })} /></label>
          <label className="edumon-signal-control edumon-signal-temperature"><span>Temperature <b>{temperatureC.toFixed(1)} °C</b></span><input disabled={patientControlsLocked} type="range" min="30" max="42" step="0.1" value={temperatureC} onChange={(event) => updatePatient({ temperatureC: Number(event.target.value) })} /></label>
        </section>
      ),
    },
    {
      id: 'physio',
      label: 'PHYSIO',
      locked: patientControlsLocked,
      content: (
        <section className="control-section edumon-physio-panel">
          <div className="control-section-title"><h2>Respiratory / gas exchange</h2></div>
          <label className="edumon-signal-control edumon-signal-capnography"><span>Patient respiratory rate <b>{Math.round(modelledRespiratory.spontaneousRespiratoryRate)}/min</b></span><input disabled={patientControlsLocked} type="range" min="0" max="40" step="1" value={clamp(modelledRespiratory.spontaneousRespiratoryRate, 0, 40)} onChange={(event) => updateModelledRespiratoryRate(Number(event.target.value))} /></label>
          <label className="edumon-signal-control edumon-signal-capnography"><span>Vd/Vt <b>{respiratory.vdVt.toFixed(2)}</b></span><input disabled={patientControlsLocked} type="range" min="0.1" max="0.9" step="0.05" value={respiratory.vdVt} onChange={(event) => updateRespiratory({ vdVt: Number(event.target.value) })} /></label>
          <label className="edumon-signal-control edumon-signal-capnography"><span>VCO₂ <b>{Math.round(respiratory.co2ProductionMlMin)} mL/min</b></span><input disabled={patientControlsLocked} type="range" min="50" max="600" step="10" value={respiratory.co2ProductionMlMin} onChange={(event) => updateRespiratory({ co2ProductionMlMin: Number(event.target.value) })} /></label>
          <label className="edumon-signal-control edumon-signal-capnography"><span>VO₂ <b>{Math.round(respiratory.oxygenConsumptionMlMin)} mL/min</b></span><input disabled={patientControlsLocked} type="range" min="50" max="600" step="10" value={respiratory.oxygenConsumptionMlMin} onChange={(event) => updateRespiratory({ oxygenConsumptionMlMin: Number(event.target.value) })} /></label>
          {teachingHost.appId === 'anaesth' && (
            <>
              <div className="control-section-title"><h2>Anaesthetic physiology</h2></div>
              <label className="edumon-signal-control edumon-signal-agent">
                <span>Anaesthetic sensitivity <b>{anaestheticPhysiology.anaestheticSensitivity >= 0 ? '+' : ''}{anaestheticPhysiology.anaestheticSensitivity.toFixed(1)}</b></span>
                <input disabled={patientControlsLocked} type="range" min="-1" max="1" step="0.1" value={anaestheticPhysiology.anaestheticSensitivity} onChange={(event) => updateAnaestheticSensitivity(Number(event.target.value))} />
              </label>
              <label className="edumon-signal-control edumon-signal-agent">
                <span>Depth of anaesthesia <b>Step {displayedAnaestheticDepth}</b></span>
                <input disabled={patientControlsLocked} type="range" min="1" max="5" step="1" value={displayedAnaestheticDepth} onChange={(event) => updateAnaestheticDepth(Number(event.target.value))} />
              </label>
            </>
          )}
        </section>
      ),
    },
    {
      id: 'teaching',
      label: 'TEACHING',
      content: (
        <div className="edumon-side-teaching">
          <EdumonTeachingLibraries host={teachingHost} role={teachingRole} sessionId={teachingSessionId} candidateCount={candidateCount} sessionPanel={sessionPanel} />
        </div>
      ),
    },
  ]

  return (
    <>
      <EdumonNibpControl timeMs={nibpTimeMs} linked={simulation?.nibp} patientState={patientState} v2Reading={v2NibpReading} onV2Measure={onV2NibpMeasure} />
      <EdumonCapnographySurface localRecoveryTime={localRecoveryTime} patientState={patientState} v2RespiratoryState={v2RespiratoryState} simulation={simulation} />
      <EdumonTemperatureSurface patientState={patientState} />
      {bisSource && <EdumonBisTrend key={bisSource.scope} source={bisSource} patientState={patientState} simulation={simulation}
        v2BisState={v2MonitorState === undefined ? undefined : { value: v2MonitorState.bisValue, simulationTime: v2MonitorState.simulationTime }} />}
      {view === 'instructor' && (
        <div className="edumon-instructor-ventilator-host">
          <EdumonVentilatorControl linkedSimulation={Boolean(simulation)} patientState={devicePatientState} onPatientStateChange={onPatientStateChange} disabled={deviceControlsLocked} v2RespiratoryState={v2RespiratoryState} onV2VentilatorChange={onV2VentilatorChange} />
        </div>
      )}
      {teachingHost.appId === 'anaesth' && (
        <EdumonAnaGasControl autoDepth={autoDepth} simulation={simulation} simulationFiSevo={simulationFiSevo} patientState={patientState} onPatientStateChange={onPatientStateChange} sideControlsLocked={deviceControlsLocked} v2VolatileState={v2VolatileState} v2MonitorState={v2MonitorState} onV2TofMeasure={onV2TofMeasure} />
      )}
      {v2RespiratoryState ? <div className="edumon-side-panel">
        <p>Use Expand preview for Session v2 actions and controls.</p>
      </div> : <SimulationControlFramework
        activeTab={actionsOnly ? 'actions' : tab}
        tabs={actionsOnly ? tabs.filter(item => item.id === 'actions') : tabs}
        onTabChange={setTab}
        profiles={actionsOnly ? [] : profiles}
        ariaLabel="EDUMON controls"
        className="edumon-side-panel"
        tabsClassName="edumon-control-tabs"
        bodyClassName="edumon-side-panel-body"
        profileClassName="edumon-profile-strip"
      />}
    </>
  )
}
