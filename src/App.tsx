import { PauseContext, usePauseGate } from './teaching/pausedActions'
import { captureMv, validMvPatient, type MvCheckpoint, type MvStageOrigin, type MvStageRecovery } from './eduvent/transitionRecovery'
import { captureRamp, prepareTransition, type PatientRamp } from './core/transitionRecovery.mjs'
import { initialLocalTransition, useLocalTransition } from './core/useLocalTransition'
import { localRunScope } from './core/localRunScope'
import { alarmResetLocked } from './alarms/alarmSessionPolicy'
import { useSessionAlarms } from './configuration/useSessionAlarms'
import { applyBannerPriorities } from './configuration/alarmPin'
import { mvAlarms, mvLowSpo2Threshold } from './alarms/alarmConfig'
import { useEffect, useMemo, useRef, useState } from 'react'
import { PatientControls, VentilatorControls } from './components/Controls'
import { EduventSessionPanel } from './eduvent/EduventSessionPanel'
import { SharedTeachingTab, SharedInstructorLiveRoom, ProductCandidateTelemetry, TeachingCandidateOverlay, TeachingLaserPointerSurface, eduventTeachingHost, useTeachingPrompts, useTeachingQuestionLibrary, type TeachingMetricSnapshot } from './teaching'
import { useSharedAlarmController, type SharedAlarmEvaluation } from './alarms/useSharedAlarmController'
import { SharedAlarmBanner } from './alarms/SharedAlarmBanner'
import { AlarmLimitActions, VerticalDualAlarmSlider } from './alarms/SharedAlarmLimits'
import { InstructorAccountControls, type DynamicScenarioDiagnosticContext } from './components/InstructorAccountControls'
import { CaseMediaPanel } from './components/CaseMediaPanel'
import { PhysiologyMeasurementsDialog } from './components/PhysiologyMeasurementsDialog'
import { SimulationTopBar } from './components/SimulationTopBar'
import { SimulationAboutDialog } from './components/SimulationAboutDialog'
import { SimulationDiagnosticsMenu, type SimulationDiagnosticAction } from './components/SimulationDiagnosticsMenu'
import { SimulationConsoleShell } from './components/SimulationConsoleShell'
import { SimulationWorkspaceShell } from './components/SimulationWorkspaceShell'
import { SimulationControlFramework } from './components/SimulationControlFramework'
import { useSimulationDisplayControls } from './components/useSimulationDisplayControls'
import { InteractiveVentilatorStrip, VentilatorModeControl } from './components/InteractiveVentilatorStrip'
import { Waveform } from './components/Waveform'
import { useSessionDisplay } from './configuration/useSessionDisplay'
import { displayFor, validWaveformSelection, waveformOptions, type OptionalWaveform, type WaveformDisplaySettings } from './configuration/display'
import { advanceSimulation, calculateMeasurements, createSimulationState } from './simulation/engine'
import { appendScenarioLog, copyDiagnosticSnapshot, copyScenarioLogs, copyScenarioSnapshot } from './diagnostics'
import type { PatientSettings, Sample, VentilatorSettings } from './simulation/types'
import type { AlarmLimits, CandidateAlarmLevel } from './alarmTypes'
import { useTeachingSession } from './session/useTeachingSession'
import { recordSessionScenarioAction } from './session/supabase'
import type { DynamicScenarioActionId, DynamicScenarioStage, DynamicScenarioTransition, InstructorScenarioSnapshot } from './instructorAccount'
import { calculatePhysiologicalMeasurements } from './physiologyMeasurements'
import { ARDS_PROFILES, ARDS_SEVERITIES, PATIENT_PROFILES, PATIENT_PROFILE_NAMES, patientMatchesProfile, type ArdsSeverity } from './patientProfiles'
import { MV_PROFILE_KEYS } from './profiles/builtinProfiles'
import { useProductProfiles } from './profiles/useProductProfiles'
import { isSimulationSpeed, SIMULATION_SPEEDS, type SimulationSpeed } from './simulationSpeed'
import { APP_VERSION } from './appVersion'
import { useScreenWakeLock } from './useScreenWakeLock'
import { useTeachingSharedOxygenFlush } from './teaching/useTeachingSharedOxygenFlush'
import { createSimulationPersistence } from './core/SimulationPersistence'
import { getSimulationProduct } from './core/products'
import './session.css'
import './physiology.css'

const initialVentilator: VentilatorSettings = {
  mode: 'VC-AC', fio2: 0.35, peep: 5, rate: 14, tidalVolume: 500, inspiratoryTime: 1,
  inspiratoryFlow: 30, plateauPercent: 0, pressureControl: 15, volumeGuaranteePressureLimit: 40, pressureSupport: 10, triggerType: 'pressure', triggerSensitivity: 2, flowTriggerSensitivity: 2, terminationSensitivity: 25,
  simvSyncWindowPercent: 25, showSimvSyncWindow: false,
  pHigh: 24, pLow: 5, tHigh: 4, tLow: 0.5,
}

const initialPatient: PatientSettings = { ...PATIENT_PROFILES.Normal }

interface EventMeasurements {
  peakPressure: number
  tidalVolume: number
  respiratoryRate: number
}

const waveformConfig: Record<OptionalWaveform, { label: string; unit: string; min: number; max: number; accent: string }> = {
  volume: { label: 'Volume', unit: 'mL', min: 0, max: 900, accent: '#83e28f' },
  co2: { label: 'CO₂', unit: 'mmHg', min: 0, max: 50, accent: '#d9c85e' },
  oesophagealPressure: { label: 'Pes', unit: 'cmH₂O', min: -20, max: 5, accent: '#d790e8' },
}

const initialWaveformDisplay: WaveformDisplaySettings = { third: 'volume', fourth: null }

const VENTILATOR_STORAGE_KEY = 'eduvent.ventilator-settings'
const PATIENT_STORAGE_KEY = 'eduvent.patient-settings'
const WAVEFORM_STORAGE_KEY = 'eduvent.waveform-display'
const PATIENT_TRANSITION_STORAGE_KEY = 'eduvent.patient-transition-seconds'
const SHOW_PATIENT_EFFORT_STORAGE_KEY = 'eduvent.show-patient-effort'
const SCENARIO_MEDIA_STORAGE_KEY = 'eduvent.scenario-media-ids'
const PATIENT_PROFILE_STORAGE_KEY = 'eduvent.patient-preset'
const ARDS_SEVERITY_STORAGE_KEY = 'eduvent.ards-severity'
const WINDOW_SAMPLES = 1200
const MINUTE_SAMPLES = 6000
const HISTORY_SAMPLES = 7200
const DT = 0.01
const TICK_STEPS = 10
const eduventPersistence = createSimulationPersistence('eduvent')

function loadStoredSettings<T extends object>(key: string, defaults: T): T {
  const name = key.startsWith('eduvent.') ? key.slice('eduvent.'.length) : key
  const parsed = eduventPersistence.readJson<Partial<T> | null>(name, null, [key])
  if (!parsed || typeof parsed !== 'object') return { ...defaults }
  return { ...defaults, ...parsed }
}


type MetricAlarmLevel = 'yellow' | 'red' | null

function Metric({ label, value, unit, alarmLevel = null }: { label: string; value: string; unit: string; alarmLevel?: MetricAlarmLevel }) {
  return <div className={`metric ${alarmLevel ? `metric-alarm-${alarmLevel}` : ''}`}><span>{label}</span><strong>{value}</strong><small>{unit}</small></div>
}

function GasMetric({ etco2, spo2, spo2AlarmLevel = null }: { etco2: string; spo2: string; spo2AlarmLevel?: MetricAlarmLevel }) {
  return (
    <div className="metric gas-metric" aria-label={`EtCO₂ ${etco2} millimetres of mercury, SpO₂ ${spo2} percent`}>
      <div className="gas-metric-item co2">
        <span>EtCO₂</span>
        <div><strong>{etco2}</strong><small>mmHg</small></div>
      </div>
      <div className={`gas-metric-item spo2 ${spo2AlarmLevel ? `metric-alarm-${spo2AlarmLevel}` : ''}`}>
        <span>SpO₂</span>
        <div><strong>{spo2}</strong><small>%</small></div>
      </div>
    </div>
  )
}

function interpolatePatientSettings(from: PatientSettings, to: PatientSettings, fraction: number): PatientSettings {
  const f = Math.max(0, Math.min(1, fraction))
  const lerp = (a: number, b: number) => a + (b - a) * f
  return {
    sex: f < 0.5 ? (from.sex ?? 'male') : (to.sex ?? 'male'),
    heightCm: lerp(from.heightCm ?? 170, to.heightCm ?? 170),
    oxygenConsumption: lerp(from.oxygenConsumption ?? 250, to.oxygenConsumption ?? 250),
    frc: lerp(from.frc ?? 2500, to.frc ?? 2500),
    shuntFraction: lerp(from.shuntFraction ?? 0.03, to.shuntFraction ?? 0.03),
    maxSpO2: lerp(from.maxSpO2 ?? 100, to.maxSpO2 ?? 100),
    compliance: lerp(from.compliance, to.compliance),
    chestWallCompliance: lerp(from.chestWallCompliance ?? 200, to.chestWallCompliance ?? 200),
    resistance: lerp(from.resistance, to.resistance),
    expiratoryResistance: lerp(from.expiratoryResistance, to.expiratoryResistance),
    expiratoryFlowLimitation: lerp(from.expiratoryFlowLimitation ?? 0, to.expiratoryFlowLimitation ?? 0),
    spontaneousRate: lerp(from.spontaneousRate, to.spontaneousRate),
    effort: lerp(from.effort, to.effort),
    neuralInspiratoryTime: lerp(from.neuralInspiratoryTime, to.neuralInspiratoryTime),
    effortRisePercent: lerp(from.effortRisePercent, to.effortRisePercent),
    effortRelaxationPercent: lerp(from.effortRelaxationPercent, to.effortRelaxationPercent),
    endExpiratoryOesophagealPressure: lerp(from.endExpiratoryOesophagealPressure, to.endExpiratoryOesophagealPressure),
    co2Production: lerp(from.co2Production, to.co2Production),
    vdVt: lerp(from.vdVt ?? 0.4, to.vdVt ?? 0.4),
  }
}


function readWaveforms(): WaveformDisplaySettings {
  const stored = loadStoredSettings(WAVEFORM_STORAGE_KEY, initialWaveformDisplay)
  const valid = (value: unknown): value is OptionalWaveform =>
    value === 'volume' || value === 'co2' || value === 'oesophagealPressure'
  return {
    third: valid(stored.third) ? stored.third : 'volume',
    fourth: valid(stored.fourth) ? stored.fourth : null,
  }
}

function FreezeWaveformIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2 9h4V5l5 7-5 7v-4H2zm20 0h-4V5l-5 7 5 7v-4h4zM11 3h2v18h-2z" fill="currentColor" />
    </svg>
  )
}

function LaserPointerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="7" cy="17" r="2.2" fill="currentColor" />
      <path d="M9 15l8.5-8.5M13.5 6.5l4 4M17.5 3.5l3 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  )
}

function NebuliserIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 4h8v4H8zM7 9h10l1 10H6L7 9z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M12 1.5v2M9 2.4l1 1.5M15 2.4l-1 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function MeasurementsInfoIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 10.7v6M12 7.2h.01" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

function AlarmSilenceIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.5 9a5.5 5.5 0 0 1 9.7-3.6M17.5 9v5l2 2H8.5M10 19h4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function DiagnosticIcon({ copied }: { copied: boolean }) {
  return copied ? (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4 4L19 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
  ) : (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4.5" y="4.5" width="15" height="15" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
      <path d="M7.5 13h2l1.4-4 2.2 7 1.5-4H17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function calculateMeasuredIERatio(samples: Sample[]): number | null {
  if (samples.length < 3) return null
  const cycles: Array<{ ti: number; te: number }> = []
  let inspirationStart: number | null = null
  let inspirationEnd: number | null = null

  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1]
    const current = samples[index]
    if (previous.phase === 'expiration' && current.phase === 'inspiration') {
      if (inspirationStart != null && inspirationEnd != null) {
        const ti = inspirationEnd - inspirationStart
        const te = current.time - inspirationEnd
        if (ti > 0.05 && te >= 0) cycles.push({ ti, te })
      }
      inspirationStart = current.time
      inspirationEnd = null
    } else if (previous.phase === 'inspiration' && current.phase === 'expiration' && inspirationStart != null) {
      inspirationEnd = current.time
    }
  }

  const recent = cycles.slice(-4)
  if (!recent.length) return null
  const totalTi = recent.reduce((sum, cycle) => sum + cycle.ti, 0)
  const totalTe = recent.reduce((sum, cycle) => sum + cycle.te, 0)
  return totalTi > 0 ? totalTe / totalTi : null
}

function getLatestBreathStart(samples: Sample[]): number | null {
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    if (samples[index].breathTrigger) return samples[index].time
    if (index > 0 && samples[index - 1].phase === 'expiration' && samples[index].phase === 'inspiration') {
      return samples[index].time
    }
  }
  return null
}

function calculateEndTidalCO2(samples: Sample[]): number | null {
  if (samples.length < 2) return null
  const terminalFlowThreshold = 0.5
  const latestTime = samples[samples.length - 1].time
  let lastExpiratoryFlowTime: number | null = null
  let terminalCandidate: number | null = null
  let lastCompleted: number | null = null

  for (let index = 0; index < samples.length; index += 1) {
    const current = samples[index]
    const previous = index > 0 ? samples[index - 1] : null

    if (current.phase === 'expiration' && current.flow < -terminalFlowThreshold) {
      lastExpiratoryFlowTime = current.time
      terminalCandidate = current.co2
    }

    // EtCO2 is the terminal expired concentration: latch the value at the point
    // expiratory flow has effectively reached zero, not the maximum CO2 seen in
    // an arbitrarily long expiratory/apnoeic interval.
    if (
      previous &&
      previous.phase === 'expiration' &&
      current.phase === 'expiration' &&
      previous.flow < -terminalFlowThreshold &&
      current.flow >= -terminalFlowThreshold &&
      terminalCandidate != null
    ) {
      lastCompleted = terminalCandidate
    }

    // If the next inspiration starts before flow crosses the near-zero threshold,
    // the final actively expired sample is still the end-tidal sample.
    if (previous && previous.phase === 'expiration' && current.phase === 'inspiration' && terminalCandidate != null) {
      lastCompleted = terminalCandidate
      terminalCandidate = null
    }
    if (previous && previous.phase === 'inspiration' && current.phase === 'expiration') terminalCandidate = null
  }

  if (lastExpiratoryFlowTime == null || latestTime - lastExpiratoryFlowTime > 20) return null
  return lastCompleted
}

function calculateEventMeasurements(samples: Sample[], apneaTime: number, latestTime: number): EventMeasurements {
  if (samples.length < 2) return { peakPressure: 0, tidalVolume: 0, respiratoryRate: 0 }

  const inspirationEnds: number[] = []
  const completedPeaks: Array<{ time: number; peak: number }> = []
  const completedExpirations: Array<{ time: number; volume: number }> = []
  let inspirationPeak = samples[0].pressure
  let expirationActive = false
  let expirationVolumeLitres = 0
  let expirationStartTime = 0
  let sawExpiratoryFlow = false

  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1]
    const current = samples[index]
    const dt = Math.max(0, current.time - previous.time)

    if (current.phase === 'inspiration') {
      inspirationPeak = previous.phase === 'expiration'
        ? current.pressure
        : Math.max(inspirationPeak, current.pressure)
    }

    if (previous.phase === 'inspiration' && current.phase === 'expiration') {
      inspirationEnds.push(current.time)
      completedPeaks.push({ time: current.time, peak: Math.max(inspirationPeak, previous.pressure) })
      inspirationPeak = current.pressure
      expirationActive = true
      expirationVolumeLitres = 0
      expirationStartTime = current.time
      sawExpiratoryFlow = false
    }

    if (expirationActive && current.phase === 'expiration') {
      const expiredFlow = Math.max(0, -current.flow) / 60
      if (expiredFlow > 0.0005) sawExpiratoryFlow = true
      expirationVolumeLitres += expiredFlow * dt

      const elapsedExpiration = current.time - expirationStartTime
      const flowSettled = sawExpiratoryFlow && elapsedExpiration > 0.15 && Math.abs(current.flow) <= 0.5
      if (flowSettled) {
        completedExpirations.push({ time: current.time, volume: expirationVolumeLitres * 1000 })
        expirationActive = false
      }
    }

    if (expirationActive && previous.phase === 'expiration' && current.phase === 'inspiration') {
      completedExpirations.push({ time: current.time, volume: expirationVolumeLitres * 1000 })
      expirationActive = false
    }
  }

  const firstTime = samples[0].time
  const rateWindowStart = Math.max(firstTime, latestTime - 60)
  const completedInspirationsInWindow = inspirationEnds.filter((time) => time >= rateWindowStart && time <= latestTime).length
  const observedRateDuration = Math.max(1, latestTime - rateWindowStart)
  const respiratoryRate = completedInspirationsInWindow * (60 / observedRateDuration)

  const latestExpiredVolume = completedExpirations[completedExpirations.length - 1]?.volume ?? 0
  const latestCompletedPeak = completedPeaks[completedPeaks.length - 1]?.peak ?? 0
  const latestBreathStart = getLatestBreathStart(samples)
  const apneaActive = latestBreathStart == null
    ? latestTime - firstTime >= apneaTime
    : latestTime - latestBreathStart >= apneaTime

  let peakPressure = latestCompletedPeak
  if (apneaActive) {
    const pressureWindow = samples.filter((sample) => sample.time >= latestTime - apneaTime)
    peakPressure = pressureWindow.length
      ? Math.max(...pressureWindow.map((sample) => sample.pressure))
      : samples[samples.length - 1].pressure
  }

  return {
    peakPressure,
    tidalVolume: latestExpiredVolume,
    respiratoryRate,
  }
}

function isHighPressureAlarmActive(samples: Sample[], limit: number): boolean {
  const starts: number[] = []
  for (let index = 0; index < samples.length; index += 1) {
    if (samples[index].breathTrigger) starts.push(index)
  }
  if (!starts.length) return false

  const latestStart = starts[starts.length - 1]
  const previousStart = starts.length > 1 ? starts[starts.length - 2] : -1
  const latestPeak = Math.max(...samples.slice(latestStart).map((sample) => sample.pressure))
  const latestCompleted = samples.slice(latestStart + 1).some((sample) => sample.phase === 'expiration')

  if (latestCompleted) return latestPeak > limit
  if (latestPeak > limit) return true
  if (previousStart >= 0) {
    const previousPeak = Math.max(...samples.slice(previousStart, latestStart).map((sample) => sample.pressure))
    return previousPeak > limit
  }
  return false
}

export default function App() {
  const [aboutOpen, setAboutOpen] = useState(false)
  const screenWakeLock = useScreenWakeLock()
  const { rows: savedPatientProfiles } = useProductProfiles<PatientSettings>('mv')
  const [instructorAccountConnected, setInstructorAccountConnected] = useState(false)
  const [ventilator, setVentilator] = useState<VentilatorSettings>(() => loadStoredSettings(VENTILATOR_STORAGE_KEY, initialVentilator))
  const [localTransition] = useState(() => initialLocalTransition('mv', validMvPatient))
  const [patient, setPatient] = useState<PatientSettings>(() => {
    if (localTransition) return localTransition.target
    const stored = loadStoredSettings(PATIENT_STORAGE_KEY, initialPatient)
    // v0.34 shipped 30% rise / 35% release as the default. Migrate that exact
    // profile once to the corrected sinusoidal normal default so existing local
    // settings do not preserve the transient flat-topped model after upgrade.
    const safeStored = { ...stored, maxSpO2: Number.isFinite(Number(stored.maxSpO2)) ? Number(stored.maxSpO2) : 100 }
    if (safeStored.effortRisePercent === 30 && safeStored.effortRelaxationPercent === 35) {
      return { ...safeStored, effortRisePercent: 50, effortRelaxationPercent: 50 }
    }
    return safeStored
  })
  const [selectedPatientProfile, setSelectedPatientProfile] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null
    return eduventPersistence.readString('patient-preset', '', [PATIENT_PROFILE_STORAGE_KEY]) || null
  })
  const [ardsSeverity, setArdsSeverity] = useState<ArdsSeverity | 'off'>(() => {
    if (typeof window === 'undefined') return 'off'
    const stored = eduventPersistence.readString('ards-severity', '', [ARDS_SEVERITY_STORAGE_KEY])
    if (stored && ARDS_SEVERITIES.includes(stored as ArdsSeverity)) return stored as ArdsSeverity
    return eduventPersistence.readString('patient-preset', '', [PATIENT_PROFILE_STORAGE_KEY]) === 'ARDS' ? 'moderate' : 'off'
  })
  const [patientTransitionSeconds, setPatientTransitionSeconds] = useState<number>(() => {
    if (typeof window === 'undefined') return 0
    const stored = eduventPersistence.readNumber('patient-transition-seconds', 0, [PATIENT_TRANSITION_STORAGE_KEY])
    return [0, 5, 10, 30, 60].includes(stored) ? stored : 0
  })
  const sessionAlarms = useSessionAlarms('mv', new URLSearchParams(location.search).has('assignment') ? 'assignment' : 'local')
  const { limits: alarmLimits, setLimits: setAlarmLimits } = sessionAlarms
  const [displayContext, setDisplayContext] = useState<{ actor: string | null; run?: import('./selfDirectedAssignments').SelfDirectedRunStart }>()
  const [waveformDisplay, setWaveformDisplay] = useState<WaveformDisplaySettings>(readWaveforms)
  const [scenarioMediaIds, setScenarioMediaIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return []
    try {
      const parsed = eduventPersistence.readJson<unknown>('scenario-media-ids', [], [SCENARIO_MEDIA_STORAGE_KEY])
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : []
    } catch {
      return []
    }
  })
  const [alarmDialogOpen, setAlarmDialogOpen] = useState(false)
  const [measurementsOpen, setMeasurementsOpen] = useState(false)
  const [showPatientEffort, setShowPatientEffort] = useState(() => eduventPersistence.readString('show-patient-effort', 'false', [SHOW_PATIENT_EFFORT_STORAGE_KEY]) === 'true')
  const [oxygenBoost, setOxygenBoost] = useState(false)
  const [oxygenBoostSecondsRemaining, setOxygenBoostSecondsRemaining] = useState(0)
  const [nebuliser, setNebuliser] = useState(false)
  const [scenarioActionEvent, setScenarioActionEvent] = useState<{ action: DynamicScenarioActionId; sequence: number } | null>(null)
  const scenarioActionSequenceRef = useRef(0)
  const [waveformFrozen, setWaveformFrozen] = useState(false)
  const [simulationPaused, setSimulationPaused] = useState(localTransition?.paused === true)
  const [simulationSpeed, setSimulationSpeed] = useState<SimulationSpeed>(
    isSimulationSpeed(localTransition?.speed) ? localTransition.speed : 1)
  const [frozenSamples, setFrozenSamples] = useState<Sample[] | null>(null)
  const [traceCursor, setTraceCursor] = useState(Math.floor(WINDOW_SAMPLES * 0.7))
  const [inspiratoryHoldRequestTime, setInspiratoryHoldRequestTime] = useState<number | null>(null)
  const [inspiratoryHoldReleaseTime, setInspiratoryHoldReleaseTime] = useState<number | null>(null)
  const [expiratoryHoldRequestTime, setExpiratoryHoldRequestTime] = useState<number | null>(null)
  const [expiratoryHoldReleaseTime, setExpiratoryHoldReleaseTime] = useState<number | null>(null)
  const [alarmOnsets, setAlarmOnsets] = useState<Record<string, number | null>>({
    apnea: null,
    pressureLimit: null,
    pressure: null,
    co2Low: null,
    co2High: null,
    spo2Low: null,
    minuteVentilationLow: null,
    minuteVentilationHigh: null,
    tidalVolumeLow: null,
    tidalVolumeHigh: null,
    respiratoryRateLow: null,
    respiratoryRateHigh: null,
    oxygenFailure: null,
  })
  const [diagnosticCopied, setDiagnosticCopied] = useState<'simulation' | 'scenario' | null>(null)
  const [diagnosticMenuOpen, setDiagnosticMenuOpen] = useState(false)
  const [candidateAlarmLevelForSession, setCandidateAlarmLevelForSession] = useState<CandidateAlarmLevel>(null)
  const [controlTab, setControlTab] = useState<'teaching' | 'vent' | 'patient' | 'physio'>('teaching')
  const [teachingLaserEnabled, setTeachingLaserEnabled] = useState(false)
  const [teachingLaserMetrics, setTeachingLaserMetrics] = useState<TeachingMetricSnapshot[] | null>(null)
  const [dynamicScenarioRuntimeHost, setDynamicScenarioRuntimeHost] = useState<HTMLDivElement | null>(null)
  const [dynamicScenarioDiagnostic, setDynamicScenarioDiagnostic] = useState<DynamicScenarioDiagnosticContext | null>(null)
  const [activeStaticScenarioName, setActiveStaticScenarioName] = useState<string | null>(null)
  const [wideInstructorLayout, setWideInstructorLayout] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 1181px)').matches)
  const simulationTimeRef = useRef(0)
  const patientTransitionRef = useRef<PatientRamp<PatientSettings> | null>(null)
  const pendingRecovery = useRef<{ target: PatientSettings; saved: MvCheckpoint | null } | null>(null)
  const stageOrigin = useRef<MvStageOrigin | undefined>(undefined)
  const scenarioClockOriginRef = useRef(WINDOW_SAMPLES * DT)

  useEffect(() => {
    const media = window.matchMedia('(min-width: 1181px)')
    const update = () => setWideInstructorLayout(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const teachingSession = useTeachingSession({
    sessionAlarms,
    patient,
    ventilator,
    alarmLimits,
    patientTransitionSeconds,
    readTransition: generation => captureMv(patientTransitionRef.current, scenarioClockOriginRef.current, simulationTimeRef.current, generation),
    setPatient: (next, saved) => {
      const target = { ...initialPatient, ...next, vdVt: next.vdVt ?? 0.4 }
      pendingRecovery.current = saved === undefined ? null : { target, saved }
      setPatient(target)
    },
    setVentilator,
    setAlarmLimits,
    setPatientTransitionSeconds,
    candidateAlarmLevel: candidateAlarmLevelForSession,
    clockOriginMs: Math.max(0, scenarioClockOriginRef.current * 1000),
    restoreClock: elapsedMs => {
      // Preserve the model's sample history; restore the scenario origin, not
      // the ventilator integrator's internal time or patient state.
      scenarioClockOriginRef.current = simulationTimeRef.current - elapsedMs / 1000
      teachingSession.updateScenarioElapsedMs(elapsedMs)
    },
    simulationPaused,
    setSimulationPaused,
    simulationSpeed,
    setSimulationSpeed,
  })

  const assignment = new URLSearchParams(location.search).has('assignment')
  const room = teachingSession.session
  const displayRole = assignment || teachingSession.role === 'candidate' || (!room && !displayContext?.actor)
    ? 'candidate' : 'instructor'
  const displayScope = assignment ? displayContext?.run?.alarmScope ?? null
    : room ? room.id : !displayContext || new URLSearchParams(location.search).has('session') ? null
    : JSON.stringify(['standalone', displayContext.actor, new URLSearchParams(location.search).get('scenario')])
  const stage = dynamicScenarioDiagnostic?.scenario.stages?.[dynamicScenarioDiagnostic.stageIndex]
  const authoredWaveforms = Boolean(activeStaticScenarioName || (stage && (stage.stageType ?? 'controls') === 'controls' &&
    (!stage.apply || stage.apply.waveformDisplay)))
  const displayPin = useSessionDisplay({
    product: 'mv', role: displayRole, scope: displayScope, standalone: !room && !assignment,
    published: assignment ? displayContext?.run?.displayDefaults : room?.alarm_settings?.displayDefaults,
    read: () => waveformDisplay, valid: validWaveformSelection,
    restore: setWaveformDisplay,
    apply: (profile, reset) => {
      if (reset || !authoredWaveforms) setWaveformDisplay(profile)
    },
    leave: () => setWaveformDisplay(readWaveforms()),
  })
  const defaultWaveforms = useMemo(() => displayPin && displayFor(displayPin, displayRole), [displayPin, displayRole])
  const sharedOxygenFlush = useTeachingSharedOxygenFlush(
    teachingSession.role,
    teachingSession.session?.id ?? null,
  )

  const candidateControlsVisible = teachingSession.role !== 'candidate' || teachingSession.session?.candidate_controls_visible !== false

  useEffect(() => {
  }, [candidateControlsVisible])

  useEffect(() => {
    if (teachingSession.role !== 'standalone') return
    const rawKey = new URLSearchParams(window.location.search).get('session') ?? ''
    const deepLinkKey = rawKey.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)
    if (deepLinkKey.length !== 6) return
    setControlTab('teaching')
  }, [teachingSession.role])

  useEffect(() => {
    if (teachingSession.role !== 'candidate') return
    const compactWorkspace = window.matchMedia('(max-width: 1180px)').matches
      || document.body.classList.contains('eduvent-tablet-landscape')
    if (compactWorkspace) return
  }, [teachingSession.role])

  const teachingPrompts = useTeachingPrompts(teachingSession.role, teachingSession.session?.id ?? null, eduventTeachingHost)
  const teachingLibrary = useTeachingQuestionLibrary(eduventTeachingHost)

  useEffect(() => {
    if (teachingSession.role !== 'instructor') setTeachingLaserEnabled(false)
  }, [teachingSession.role])

  useEffect(() => {
    if (!teachingLaserEnabled && teachingSession.role !== 'candidate') setTeachingLaserMetrics(null)
  }, [teachingLaserEnabled, teachingSession.role])

  const candidateWaveformOptions = useMemo(
    () => teachingSession.candidateOesophagealPressureAllowed
      ? waveformOptions
      : waveformOptions.filter((option) => option.value !== 'oesophagealPressure'),
    [teachingSession.candidateOesophagealPressureAllowed],
  )
  const oesophagealMonitoringEnabled = teachingSession.candidateOesophagealPressureAllowed && (
    waveformDisplay.third === 'oesophagealPressure' || waveformDisplay.fourth === 'oesophagealPressure'
  )

  const teachingMetric = (label: string) => teachingLaserMetrics?.find((metric) => metric.label === label) ?? null

  const currentInstructorScenario: InstructorScenarioSnapshot = {
    ventilator,
    patient,
    alarmLimits,
    patientTransitionSeconds,
    waveformDisplay,
    mediaIds: scenarioMediaIds,
  }

  const loadInstructorScenario = (
    scenario: InstructorScenarioSnapshot,
    options?: { pauseSimulation?: boolean; resetScenarioClock?: boolean; stageTransition?: DynamicScenarioStage; recovery?: MvStageRecovery },
  ) => {
    const pauseSimulation = options?.pauseSimulation ?? true
    const resetScenarioClock = options?.resetScenarioClock ?? true
    if (teachingSession.role === 'instructor' && pauseSimulation) setSimulationPaused(true)
    setWaveformFrozen(false)
    setFrozenSamples(null)
    const recovery = options?.recovery
    if (recovery) scenarioClockOriginRef.current = simulationTimeRef.current - recovery.time
    else if (resetScenarioClock) scenarioClockOriginRef.current = simulationTimeRef.current
    appendScenarioLog('scenario.loaded', {
      role: teachingSession.role,
      sessionId: teachingSession.session?.id ?? null,
      kind: scenario.kind ?? 'static',
      ventilatorMode: scenario.ventilator.mode,
      fio2: scenario.ventilator.fio2,
      peep: scenario.ventilator.peep,
      mediaCount: scenario.mediaIds?.length ?? 0,
    })
    if (scenarioStageTransitionTimerRef.current != null) {
      window.clearInterval(scenarioStageTransitionTimerRef.current)
      scenarioStageTransitionTimerRef.current = null
    }
    scenarioStageTransitionRunningRef.current = false
    stageOrigin.current = undefined

    const transitionStage = options?.stageTransition
    const transitionDefault = transitionStage?.transition ?? { mode: 'immediate' as const }
    const transitionOverrides = transitionStage?.transitionOverrides ?? {}
    const selectedVentilator = new Set((transitionStage?.apply?.ventilator ?? Object.keys(scenario.ventilator)).map(String))
    const selectedPatient = new Set((transitionStage?.apply?.patient ?? Object.keys(scenario.patient)).map(String))
    const fromVentilator = recovery?.stage?.fromVentilator ?? { ...ventilator }
    const fromPatient = recovery?.stage?.fromPatient ?? { ...effectivePatientRef.current }
    const targetVentilator = { ...scenario.ventilator }
    const targetPatient = { ...initialPatient, ...scenario.patient, vdVt: scenario.patient.vdVt ?? 0.4 }

    const policyFor = (group: 'ventilator' | 'patient', key: string): DynamicScenarioTransition => {
      const overrides = transitionOverrides[group] as Record<string, DynamicScenarioTransition> | undefined
      return overrides?.[key] ?? transitionDefault
    }
    const canLinear = (from: unknown, to: unknown, policy: DynamicScenarioTransition) =>
      policy.mode === 'linear' && policy.durationSeconds > 0 && typeof from === 'number' && typeof to === 'number' && Number.isFinite(from) && Number.isFinite(to)

    const linearVentilatorKeys = Object.keys(targetVentilator).filter((key) => selectedVentilator.has(key) && canLinear((fromVentilator as unknown as Record<string, unknown>)[key], (targetVentilator as unknown as Record<string, unknown>)[key], policyFor('ventilator', key)))
    const linearPatientKeys = Object.keys(targetPatient).filter((key) => selectedPatient.has(key) && canLinear((fromPatient as unknown as Record<string, unknown>)[key], (targetPatient as unknown as Record<string, unknown>)[key], policyFor('patient', key)))

    if (recovery?.manual) {
      pendingRecovery.current = { target: targetPatient, saved: { ramp: recovery.manual, time: recovery.time, generation: 0 } }
    }
    if (!transitionStage || (!linearVentilatorKeys.length && !linearPatientKeys.length)) {
      setVentilator(targetVentilator)
      setPatient(targetPatient)
    } else {
      scenarioStageTransitionRunningRef.current = true
      const initialVentilatorState = { ...targetVentilator } as unknown as Record<string, unknown>
      const initialPatientState = { ...targetPatient } as unknown as Record<string, unknown>
      for (const key of linearVentilatorKeys) initialVentilatorState[key] = (fromVentilator as unknown as Record<string, unknown>)[key]
      for (const key of linearPatientKeys) initialPatientState[key] = (fromPatient as unknown as Record<string, unknown>)[key]
      setVentilator(initialVentilatorState as unknown as VentilatorSettings)
      setPatient(initialPatientState as unknown as PatientSettings)
      const startedAt = recovery?.stage ? scenarioClockOriginRef.current + recovery.stage.start : simulationTimeRef.current
      stageOrigin.current = { fromPatient, fromVentilator, start: startedAt - scenarioClockOriginRef.current }
      const update = () => {
        const elapsed = Math.max(0, simulationTimeRef.current - startedAt)
        let complete = true
        const nextVentilator = { ...targetVentilator } as unknown as Record<string, unknown>
        const nextPatient = { ...targetPatient } as unknown as Record<string, unknown>
        for (const key of linearVentilatorKeys) {
          const policy = policyFor('ventilator', key)
          const duration = policy.mode === 'linear' ? Math.max(0.001, policy.durationSeconds) : 0.001
          const fraction = Math.min(1, elapsed / duration)
          const from = Number((fromVentilator as unknown as Record<string, unknown>)[key])
          const to = Number((targetVentilator as unknown as Record<string, unknown>)[key])
          nextVentilator[key] = from + (to - from) * fraction
          if (fraction < 1) complete = false
        }
        for (const key of linearPatientKeys) {
          const policy = policyFor('patient', key)
          const duration = policy.mode === 'linear' ? Math.max(0.001, policy.durationSeconds) : 0.001
          const fraction = Math.min(1, elapsed / duration)
          const from = Number((fromPatient as unknown as Record<string, unknown>)[key])
          const to = Number((targetPatient as unknown as Record<string, unknown>)[key])
          nextPatient[key] = from + (to - from) * fraction
          if (fraction < 1) complete = false
        }
        setVentilator(nextVentilator as unknown as VentilatorSettings)
        setPatient(nextPatient as unknown as PatientSettings)
        if (complete) {
          if (scenarioStageTransitionTimerRef.current != null) window.clearInterval(scenarioStageTransitionTimerRef.current)
          scenarioStageTransitionTimerRef.current = null
          stageOrigin.current = undefined
          window.setTimeout(() => { scenarioStageTransitionRunningRef.current = false }, 0)
        }
      }
      scenarioStageTransitionTimerRef.current = window.setInterval(update, 200)
      if (recovery) update()
    }
    setAlarmLimits({ ...scenario.alarmLimits })
    setPatientTransitionSeconds(scenario.patientTransitionSeconds)
    setWaveformDisplay({ ...scenario.waveformDisplay })
    setScenarioMediaIds([...(scenario.mediaIds ?? [])])
  }

  const startInstructorSession = async (scenario?: InstructorScenarioSnapshot) => {
    if (scenario) {
      loadInstructorScenario(scenario)
      await teachingSession.startInstructor({
        patient: { ...initialPatient, ...scenario.patient, vdVt: scenario.patient.vdVt ?? 0.4 },
        ventilator: scenario.ventilator,
        alarmLimits: scenario.alarmLimits,
        patientTransitionSeconds: scenario.patientTransitionSeconds,
      })
      return
    }
    await teachingSession.startInstructor()
  }

  useEffect(() => {
    if (teachingSession.candidateOesophagealPressureAllowed) return
    setWaveformDisplay((current) => {
      const nextThird: OptionalWaveform = current.third === 'oesophagealPressure' ? 'volume' : current.third
      let nextFourth = current.fourth === 'oesophagealPressure' ? null : current.fourth
      if (nextFourth === nextThird) nextFourth = nextThird === 'volume' ? 'co2' : 'volume'
      if (nextThird === current.third && nextFourth === current.fourth) return current
      return { third: nextThird, fourth: nextFourth }
    })
  }, [teachingSession.candidateOesophagealPressureAllowed, waveformDisplay])

  const simulationStateRef = useRef(createSimulationState())
  const effectivePatientRef = useRef<PatientSettings>({ ...patient })
  const scenarioStageTransitionTimerRef = useRef<number | null>(null)
  const scenarioStageTransitionRunningRef = useRef(false)
  const alarmSilenceLongPressTimeoutRef = useRef<number | null>(null)
  const alarmSilenceLongPressTriggeredRef = useRef(false)
  const freezeLongPressTimeoutRef = useRef<number | null>(null)
  const freezeLongPressTriggeredRef = useRef(false)
  const oxygenLongPressTimeoutRef = useRef<number | null>(null)
  const oxygenLongPressTriggeredRef = useRef(false)
  const oxygenBoostDeadlineRef = useRef<number | null>(null)
  const alarmHistoryRef = useRef<Record<string, { everTriggered: boolean; triggerCount: number; firstTriggeredAt: number | null; lastTriggeredAt: number | null }>>({})
  const [timeline, setTimeline] = useState<Sample[]>(() => {
    // The sample window is private to the integrator, not elapsed lesson time.
    // Seed it from the same point on the ramp as the first resumed tick.
    if (localTransition) {
      const restored = prepareTransition(localTransition.ramp, patient, localTransition.time, validMvPatient,
        interpolatePatientSettings, WINDOW_SAMPLES * DT - localTransition.time)
      effectivePatientRef.current = restored.effective
      patientTransitionRef.current = restored.ramp
    }
    const initialSamples = advanceSimulation(
      simulationStateRef.current,
      ventilator,
      effectivePatientRef.current,
      0,
      WINDOW_SAMPLES,
      DT,
    )
    simulationTimeRef.current = WINDOW_SAMPLES * DT
    return initialSamples
  })

  useEffect(() => {
    eduventPersistence.writeJson('ventilator-settings', ventilator)
  }, [ventilator])

  useEffect(() => {
    eduventPersistence.writeJson('patient-settings', patient)
  }, [patient])

  useEffect(() => {
    eduventPersistence.writeNumber('patient-transition-seconds', patientTransitionSeconds)
  }, [patientTransitionSeconds])

  const { manual: localScope } = localRunScope('mv', teachingSession,
    new URLSearchParams(location.search), Boolean(dynamicScenarioDiagnostic))
  useLocalTransition(localScope, () => ({ ramp: patientTransitionRef.current, time: simulationTimeRef.current,
    paused: simulationPaused, speed: simulationSpeed }),
    validMvPatient, saved => {
      pendingRecovery.current = { target: saved.target, saved: { ...saved, generation: 0 } }
      setPatient(saved.target)
      setPatientTransitionSeconds(saved.ramp.duration)
      if (teachingSession.role === 'standalone') {
        if (typeof saved.paused === 'boolean') setSimulationPaused(saved.paused)
        if (isSimulationSpeed(saved.speed)) setSimulationSpeed(saved.speed)
      }
    })

  useEffect(() => {
    const restored = pendingRecovery.current
    if (restored) {
      if (patient !== restored.target) return
      pendingRecovery.current = null
      const saved = restored.saved
      const origin = scenarioClockOriginRef.current
      const now = Math.max(saved?.time ?? 0, simulationTimeRef.current - origin)
      const transition = prepareTransition(saved?.ramp, patient, now, validMvPatient, interpolatePatientSettings,
        simulationTimeRef.current - now)
      patientTransitionRef.current = transition.ramp
      effectivePatientRef.current = transition.effective
      return
    }
    if (scenarioStageTransitionRunningRef.current) {
      effectivePatientRef.current = { ...patient }
      patientTransitionRef.current = null
      return
    }
    if (patientTransitionSeconds <= 0) {
      effectivePatientRef.current = { ...patient }
      patientTransitionRef.current = null
      return
    }
    patientTransitionRef.current = {
      from: { ...effectivePatientRef.current },
      to: { ...patient },
      start: simulationTimeRef.current,
      duration: patientTransitionSeconds,
    }
  }, [patient, patientTransitionSeconds])

  useEffect(() => {
    if (teachingSession.candidateAlarmsLocked) setAlarmDialogOpen(false)
  }, [teachingSession.candidateAlarmsLocked])

  useEffect(() => {
    // Only the old, unconfigured standalone preference is product-wide.
    if (!displayPin && !assignment && !room && displayContext) eduventPersistence.writeJson('waveform-display', waveformDisplay)
  }, [waveformDisplay])

  useEffect(() => {
    eduventPersistence.writeJson('scenario-media-ids', scenarioMediaIds)
  }, [scenarioMediaIds])

  useEffect(() => {
    eduventPersistence.writeString('show-patient-effort', String(showPatientEffort))
  }, [showPatientEffort])

  useEffect(() => {
    if (!oxygenBoost) return

    const updateCountdown = () => {
      const deadline = oxygenBoostDeadlineRef.current
      if (deadline == null) return
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      setOxygenBoostSecondsRemaining(remaining)
      if (remaining <= 0) {
        oxygenBoostDeadlineRef.current = null
        setOxygenBoost(false)
      }
    }

    updateCountdown()
    const interval = window.setInterval(updateCountdown, 250)
    return () => window.clearInterval(interval)
  }, [oxygenBoost])

  const oxygenBoostActive = oxygenBoost || sharedOxygenFlush.active
  const effectiveVentilator = useMemo(() => ({ ...ventilator, fio2: oxygenBoostActive ? 1 : ventilator.fio2 }), [ventilator, oxygenBoostActive])
  const holdOptions = useMemo(() => ({
    inspiratoryHoldRequestTime,
    inspiratoryHoldReleaseTime,
    expiratoryHoldRequestTime,
    expiratoryHoldReleaseTime,
    pressureLimit: alarmLimits.pressureLimit,
  }), [inspiratoryHoldRequestTime, inspiratoryHoldReleaseTime, expiratoryHoldRequestTime, expiratoryHoldReleaseTime, alarmLimits.pressureLimit])

  // Keep the engine timer independent from React setting updates. Dynamic scenario
  // transitions deliberately update patient/ventilator state several times per
  // second; those renders must not tear down and recreate the 100 ms engine loop.
  const enginePatientRef = useRef(patient)
  const engineVentilatorRef = useRef(effectiveVentilator)
  const engineHoldOptionsRef = useRef(holdOptions)
  const engineSimulationSpeedRef = useRef(simulationSpeed)
  enginePatientRef.current = patient
  engineVentilatorRef.current = effectiveVentilator
  engineHoldOptionsRef.current = holdOptions
  engineSimulationSpeedRef.current = simulationSpeed

  const followingClock = teachingSession.role === 'candidate'
  const sessionClock = teachingSession.clock.follower
  const sharedSimulation = teachingSession.runtimeMode === 'simulation'
  useEffect(() => {
    if (simulationPaused && !followingClock) return
    const timer = window.setInterval(() => {
      const startTime = simulationTimeRef.current
      const elapsedMs = Math.max(0, startTime - scenarioClockOriginRef.current) * 1000
      const budget = followingClock
        ? sessionClock.advance(teachingSession.runtimeMode, elapsedMs, TICK_STEPS * DT * 1000,
            simulationPaused, engineSimulationSpeedRef.current, 500)
        : simulationPaused ? 0 : TICK_STEPS * DT * 1000 * engineSimulationSpeedRef.current
      const tickSteps = Math.round(budget / (DT * 1000))
      if (tickSteps <= 0) return
      const transition = patientTransitionRef.current
      const targetPatient = enginePatientRef.current
      let simulationPatient = targetPatient
      if (transition) {
        const progress = (startTime - transition.start) / Math.max(transition.duration, 0.001)
        simulationPatient = interpolatePatientSettings(transition.from, transition.to, progress)
        effectivePatientRef.current = simulationPatient
        if (progress >= 1) {
          simulationPatient = { ...transition.to }
          effectivePatientRef.current = simulationPatient
          patientTransitionRef.current = null
        }
      } else {
        effectivePatientRef.current = { ...targetPatient }
      }
      const nextSamples = advanceSimulation(
        simulationStateRef.current,
        engineVentilatorRef.current,
        simulationPatient,
        startTime,
        tickSteps,
        DT,
        engineHoldOptionsRef.current,
      )
      simulationTimeRef.current = startTime + tickSteps * DT
      setTimeline((current) => {
        const combined = [...current, ...nextSamples]
        return combined.length > HISTORY_SAMPLES ? combined.slice(-HISTORY_SAMPLES) : combined
      })
    }, 100)
    return () => window.clearInterval(timer)
  }, [simulationPaused, followingClock, sessionClock, teachingSession.runtimeMode])

  const movingSamples = useMemo(() => timeline.slice(-WINDOW_SAMPLES), [timeline])
  const displayControls = useSimulationDisplayControls<Sample[]>({
    role: teachingSession.role,
    sessionId: teachingSession.session?.id ?? null,
    frozen: waveformFrozen,
    setFrozen: setWaveformFrozen,
    frozenSnapshot: frozenSamples,
    setFrozenSnapshot: setFrozenSamples,
    captureSnapshot: () => movingSamples,
    laserEnabled: teachingLaserEnabled,
    setLaserEnabled: setTeachingLaserEnabled,
    onFreezeActivated: () => {
      recordScenarioAction('freeze-waveform')
      setTraceCursor(Math.min(Math.floor(movingSamples.length * 0.7), Math.max(0, movingSamples.length - 1)))
    },
  })
  const samples = waveformFrozen && frozenSamples ? frozenSamples : movingSamples
  const measurementSamples = useMemo(() => timeline.slice(-MINUTE_SAMPLES), [timeline])
  const measures = useMemo(() => calculateMeasurements(measurementSamples, effectiveVentilator), [measurementSamples, effectiveVentilator])
  const physiologyMeasurements = useMemo(() => calculatePhysiologicalMeasurements(measurementSamples, effectiveVentilator, effectivePatientRef.current), [measurementSamples, effectiveVentilator, patient])
  const latestSlowMeasurementsRef = useRef({
    meanPressure: physiologyMeasurements.meanPressure,
    alveolarMinuteVentilation: physiologyMeasurements.alveolarMinuteVentilation,
  })
  const [slowDisplayMeasurements, setSlowDisplayMeasurements] = useState(() => ({
    meanPressure: physiologyMeasurements.meanPressure,
    alveolarMinuteVentilation: physiologyMeasurements.alveolarMinuteVentilation,
  }))
  useEffect(() => {
    latestSlowMeasurementsRef.current = {
      meanPressure: physiologyMeasurements.meanPressure,
      alveolarMinuteVentilation: physiologyMeasurements.alveolarMinuteVentilation,
    }
  }, [physiologyMeasurements.meanPressure, physiologyMeasurements.alveolarMinuteVentilation])
  useEffect(() => {
    const update = () => setSlowDisplayMeasurements({ ...latestSlowMeasurementsRef.current })
    update()
    const timer = window.setInterval(update, 10_000)
    return () => window.clearInterval(timer)
  }, [])
  const displayedPhysiologyMeasurements = useMemo(() => ({
    ...physiologyMeasurements,
    meanPressure: slowDisplayMeasurements.meanPressure,
    alveolarMinuteVentilation: slowDisplayMeasurements.alveolarMinuteVentilation,
  }), [physiologyMeasurements, slowDisplayMeasurements])
  const measuredIERatio = useMemo(() => calculateMeasuredIERatio(measurementSamples), [measurementSamples])
  const endTidalCO2 = useMemo(() => calculateEndTidalCO2(measurementSamples), [measurementSamples])
  const selectedSample = samples[Math.min(traceCursor, Math.max(0, samples.length - 1))]
  const latestSample = movingSamples[movingSamples.length - 1]
  const patientEffortVisible = teachingSession.role === 'candidate' ? teachingSession.candidatePatientEffortVisible : showPatientEffort
  const activeMode = latestSample?.mode ?? ventilator.mode
  const currentSimulationTime = latestSample?.time ?? simulationTimeRef.current
  const scenarioElapsedTime = Math.max(0, currentSimulationTime - scenarioClockOriginRef.current)
  // Teaching shares the lesson clock, not the learner's stage progress.
  // Simulation displays the time actually reached by the ventilator model.
  const lessonMs = followingClock && !sharedSimulation ? sessionClock.lessonTime() : undefined
  const displayedScenarioElapsedTime = lessonMs === undefined ? scenarioElapsedTime : lessonMs / 1000

  useEffect(() => {
    if (teachingSession.role !== 'candidate') teachingSession.updateScenarioElapsedMs(scenarioElapsedTime * 1000)
  }, [teachingSession.role, scenarioElapsedTime])

  const eventMeasures = useMemo(
    () => calculateEventMeasurements(measurementSamples, alarmLimits.apneaTime, currentSimulationTime),
    [measurementSamples, alarmLimits.apneaTime, currentSimulationTime],
  )
  let latestNonZeroVolumeTime: number | null = null
  for (let index = measurementSamples.length - 1; index >= 0; index -= 1) {
    const sample = measurementSamples[index]
    if (sample.time < scenarioClockOriginRef.current) break
    if (Math.abs(sample.volume) > 1) {
      latestNonZeroVolumeTime = sample.time
      break
    }
  }
  const volumeZeroDuration = latestNonZeroVolumeTime == null
    ? scenarioElapsedTime
    : Math.max(0, currentSimulationTime - latestNonZeroVolumeTime)
  const tidalVolumeDisplayAvailable = volumeZeroDuration <= 10
  const inspiratoryHoldPressed = inspiratoryHoldRequestTime != null && inspiratoryHoldReleaseTime == null
  const expiratoryHoldPressed = expiratoryHoldRequestTime != null && expiratoryHoldReleaseTime == null
  const ieRatio = Math.max(0, 60 / Math.max(ventilator.rate, 1) / Math.max(ventilator.inspiratoryTime, 0.2) - 1)
  const conventionalTimedMode = activeMode !== 'PSV' && activeMode !== 'APRV' && activeMode !== 'BIPAP'
  const volumeMandatoryMode = activeMode === 'VC-AC' || activeMode === 'SIMV-VC'
  const simvMode = activeMode === 'SIMV-VC' || activeMode === 'SIMV-PC'
  const manualHoldAvailable = activeMode !== 'PSV' && activeMode !== 'BIPAP'

  const latestBreathStart = useMemo(() => getLatestBreathStart(timeline), [timeline])
  const apneaAlarmActive = latestBreathStart == null
    ? currentSimulationTime >= alarmLimits.apneaTime
    : currentSimulationTime - latestBreathStart >= alarmLimits.apneaTime
  const pressureLimitAlarmActive = useMemo(
    () => measurementSamples.some((sample) => sample.pressureLimitHit && currentSimulationTime - sample.time <= 5),
    [measurementSamples, currentSimulationTime],
  )
  const pressureAlarmActive = useMemo(
    () => isHighPressureAlarmActive(timeline, alarmLimits.peakPressure),
    [timeline, alarmLimits.peakPressure],
  )
  const minuteVentilationAvailable = measures.minuteVentilation > 0 || currentSimulationTime >= 5
  const minuteVentilationLowAlarmActive = minuteVentilationAvailable && measures.minuteVentilation < alarmLimits.minuteVentilationMin
  const minuteVentilationHighAlarmActive = minuteVentilationAvailable && measures.minuteVentilation > alarmLimits.minuteVentilationMax
  const tidalVolumeAlarmValue = eventMeasures.tidalVolume
  const tidalVolumeAvailable = tidalVolumeDisplayAvailable && tidalVolumeAlarmValue > 0
  const tidalVolumeLowAlarmActive = tidalVolumeAvailable && tidalVolumeAlarmValue < alarmLimits.tidalVolumeMin
  const tidalVolumeHighAlarmActive = tidalVolumeAvailable && tidalVolumeAlarmValue > alarmLimits.tidalVolumeMax
  const respiratoryRateAvailable = eventMeasures.respiratoryRate > 0 || currentSimulationTime >= 5
  const respiratoryRateLowAlarmActive = respiratoryRateAvailable && eventMeasures.respiratoryRate < alarmLimits.respiratoryRateMin
  const respiratoryRateHighAlarmActive = respiratoryRateAvailable && eventMeasures.respiratoryRate > alarmLimits.respiratoryRateMax
  const spo2LowAlarmActive = latestSample?.spo2 != null && latestSample.spo2 < mvLowSpo2Threshold
  // Reserved for upcoming scenario/instructor controls.
  const oxygenFailureActive = false

  // Once apnoea is established it is the dominant ventilatory alarm. Secondary
  // pressure/volume/rate/minute-ventilation alarms are suppressed until breaths
  // resume; oxygen failure remains independent and must still be annunciated.
  const suppressSecondaryAlarmsForApnea = apneaAlarmActive
  const alarmConditions = {
    apnea: apneaAlarmActive,
    pressureLimit: pressureLimitAlarmActive,
    pressure: !suppressSecondaryAlarmsForApnea && pressureAlarmActive,
    minuteVentilationLow: !suppressSecondaryAlarmsForApnea && minuteVentilationLowAlarmActive,
    minuteVentilationHigh: !suppressSecondaryAlarmsForApnea && minuteVentilationHighAlarmActive,
    tidalVolumeLow: !suppressSecondaryAlarmsForApnea && tidalVolumeLowAlarmActive,
    tidalVolumeHigh: !suppressSecondaryAlarmsForApnea && tidalVolumeHighAlarmActive,
    respiratoryRateLow: !suppressSecondaryAlarmsForApnea && respiratoryRateLowAlarmActive,
    respiratoryRateHigh: !suppressSecondaryAlarmsForApnea && respiratoryRateHighAlarmActive,
    spo2Low: spo2LowAlarmActive,
    oxygenFailure: oxygenFailureActive,
  }

  const alarmEvaluations = useMemo<SharedAlarmEvaluation[]>(() => [
    { ...mvAlarms.apnea, active: apneaAlarmActive },
    { ...mvAlarms.pressureLimit, active: pressureLimitAlarmActive },
    { ...mvAlarms.pressure, active: pressureAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.minuteVentilationLow, active: minuteVentilationLowAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.minuteVentilationHigh, active: minuteVentilationHighAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.tidalVolumeLow, active: tidalVolumeLowAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.tidalVolumeHigh, active: tidalVolumeHighAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.respiratoryRateLow, active: respiratoryRateLowAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.respiratoryRateHigh, active: respiratoryRateHighAlarmActive, visible: !suppressSecondaryAlarmsForApnea },
    { ...mvAlarms.spo2Low, active: spo2LowAlarmActive },
    { ...mvAlarms.oxygenFailure, active: oxygenFailureActive },
  ], [apneaAlarmActive, pressureLimitAlarmActive, pressureAlarmActive, minuteVentilationLowAlarmActive, minuteVentilationHighAlarmActive, tidalVolumeLowAlarmActive, tidalVolumeHighAlarmActive, respiratoryRateLowAlarmActive, respiratoryRateHighAlarmActive, spo2LowAlarmActive, oxygenFailureActive, suppressSecondaryAlarmsForApnea])

  useEffect(() => {
    setAlarmOnsets((current) => {
      let changed = false
      const next = { ...current }
      for (const [key, active] of Object.entries(alarmConditions)) {
        if (active && next[key] == null) {
          next[key] = currentSimulationTime
          changed = true
          const previousHistory = alarmHistoryRef.current[key]
          alarmHistoryRef.current[key] = {
            everTriggered: true,
            triggerCount: (previousHistory?.triggerCount ?? 0) + 1,
            firstTriggeredAt: previousHistory?.firstTriggeredAt ?? currentSimulationTime,
            lastTriggeredAt: currentSimulationTime,
          }
        }
        if (!active && next[key] != null) { next[key] = null; changed = true }
      }
      return changed ? next : current
    })
  }, [apneaAlarmActive, pressureLimitAlarmActive, pressureAlarmActive, minuteVentilationLowAlarmActive, minuteVentilationHighAlarmActive, tidalVolumeLowAlarmActive, tidalVolumeHighAlarmActive, respiratoryRateLowAlarmActive, respiratoryRateHighAlarmActive, spo2LowAlarmActive, oxygenFailureActive, currentSimulationTime])

  const alarmController = useSharedAlarmController({
    role: teachingSession.role,
    sessionId: teachingSession.session?.id ?? null,
    policy: {
      syncAlarms: sharedSimulation && Boolean(teachingSession.session?.sync_alarms),
      candidateCanEditAlarms: Boolean(teachingSession.session?.candidate_can_edit_alarms),
      alarmsSilent: Boolean(teachingSession.session?.alarms_silent),
    },
    evaluations: applyBannerPriorities(alarmEvaluations, sessionAlarms.pin),
    paused: simulationPaused,
    onAudibleLevelChange: setCandidateAlarmLevelForSession,
  })
  const alarmLifecycle = alarmController.lifecycle
  const audibleAlarmLevel: CandidateAlarmLevel = alarmController.audibleLevel
  const alarmLevel = alarmController.level
  const alarmSilenced = alarmController.silenced
  const visibleAlarmKeys = alarmController.visibleKeys
  const measurementAlarmNeedsAttention = alarmController.needsAttention
  const alarmLabels = alarmController.labels
  const ppeakMetricAlarm: MetricAlarmLevel = measurementAlarmNeedsAttention('pressureLimit', 'pressure') ? 'yellow' : null
  const tidalVolumeMetricAlarm: MetricAlarmLevel = measurementAlarmNeedsAttention('tidalVolumeLow', 'tidalVolumeHigh') ? 'yellow' : null
  const minuteVentilationMetricAlarm: MetricAlarmLevel = measurementAlarmNeedsAttention('minuteVentilationLow', 'minuteVentilationHigh') ? 'yellow' : null
  const respiratoryRateMetricAlarm: MetricAlarmLevel = apneaAlarmActive && !alarmLifecycle.apnea?.acknowledged
    ? 'red'
    : measurementAlarmNeedsAttention('respiratoryRateLow', 'respiratoryRateHigh') ? 'yellow' : null
  const spo2MetricAlarm: MetricAlarmLevel = spo2LowAlarmActive ? 'red' : null

  useEffect(() => () => {
    if (alarmSilenceLongPressTimeoutRef.current != null) window.clearTimeout(alarmSilenceLongPressTimeoutRef.current)
    if (freezeLongPressTimeoutRef.current != null) window.clearTimeout(freezeLongPressTimeoutRef.current)
    if (oxygenLongPressTimeoutRef.current != null) window.clearTimeout(oxygenLongPressTimeoutRef.current)
    if (scenarioStageTransitionTimerRef.current != null) window.clearInterval(scenarioStageTransitionTimerRef.current)
  }, [])

  useEffect(() => {
    if (!waveformFrozen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      const direction = event.key === 'ArrowLeft' ? -1 : 1
      setTraceCursor((current) => Math.max(0, Math.min(samples.length - 1, current + direction)))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [waveformFrozen, samples.length])

  useEffect(() => {
    if (!waveformFrozen) {
      if (frozenSamples) setFrozenSamples(null)
      return
    }
    if (frozenSamples) return
    setFrozenSamples(movingSamples)
    setTraceCursor(Math.min(Math.floor(movingSamples.length * 0.7), Math.max(0, movingSamples.length - 1)))
  }, [waveformFrozen, frozenSamples, movingSamples])

  const recordScenarioAction = (action: DynamicScenarioActionId) => {
    const sequence = scenarioActionSequenceRef.current + 1
    scenarioActionSequenceRef.current = sequence
    setScenarioActionEvent({ action, sequence })
    if (teachingSession.role === 'candidate' && teachingSession.session?.id) void recordSessionScenarioAction(teachingSession.session.id, action).catch(() => undefined)
  }

  const toggleFreeze = displayControls.toggleFreeze

  const startFreezeLongPress = () => {
    if (teachingSession.role !== 'instructor' || !teachingSession.session?.id) return
    freezeLongPressTriggeredRef.current = false
    if (freezeLongPressTimeoutRef.current != null) window.clearTimeout(freezeLongPressTimeoutRef.current)
    freezeLongPressTimeoutRef.current = window.setTimeout(() => {
      freezeLongPressTimeoutRef.current = null
      freezeLongPressTriggeredRef.current = true
      displayControls.setSharedFrozen(!displayControls.sharedFrozen)
    }, 700)
  }

  const finishFreezePress = () => {
    if (freezeLongPressTimeoutRef.current != null) {
      window.clearTimeout(freezeLongPressTimeoutRef.current)
      freezeLongPressTimeoutRef.current = null
    }
  }

  const handleFreezeClick = () => {
    if (freezeLongPressTriggeredRef.current) {
      freezeLongPressTriggeredRef.current = false
      return
    }
    toggleFreeze()
  }

  const beginInspiratoryHold = () => {
    if (waveformFrozen || simulationPaused || !manualHoldAvailable || inspiratoryHoldPressed) return
    recordScenarioAction('inspiratory-hold')
    setExpiratoryHoldRequestTime(null)
    setExpiratoryHoldReleaseTime(null)
    setInspiratoryHoldRequestTime(currentSimulationTime)
    setInspiratoryHoldReleaseTime(null)
  }

  const releaseInspiratoryHold = () => {
    if (!inspiratoryHoldPressed) return
    setInspiratoryHoldReleaseTime(currentSimulationTime)
    setFrozenSamples(movingSamples)
    setTraceCursor(Math.min(Math.floor(movingSamples.length * 0.7), Math.max(0, movingSamples.length - 1)))
    setWaveformFrozen(true)
  }

  const beginExpiratoryHold = () => {
    if (waveformFrozen || simulationPaused || activeMode === 'BIPAP' || expiratoryHoldPressed) return
    recordScenarioAction('expiratory-hold')
    setInspiratoryHoldRequestTime(null)
    setInspiratoryHoldReleaseTime(null)
    setExpiratoryHoldRequestTime(currentSimulationTime)
    setExpiratoryHoldReleaseTime(null)
  }

  const releaseExpiratoryHold = () => {
    if (!expiratoryHoldPressed) return
    setExpiratoryHoldReleaseTime(currentSimulationTime)
    setFrozenSamples(movingSamples)
    setTraceCursor(Math.min(Math.floor(movingSamples.length * 0.7), Math.max(0, movingSamples.length - 1)))
    setWaveformFrozen(true)
  }

  const silenceAlarm = (durationMs = 120000) => alarmController.silenceFor(durationMs)

  const clearAlarmSilenceLongPress = () => {
    if (alarmSilenceLongPressTimeoutRef.current != null) {
      window.clearTimeout(alarmSilenceLongPressTimeoutRef.current)
      alarmSilenceLongPressTimeoutRef.current = null
    }
  }

  const startAlarmSilenceLongPress = () => {
    clearAlarmSilenceLongPress()
    alarmSilenceLongPressTriggeredRef.current = false
    alarmSilenceLongPressTimeoutRef.current = window.setTimeout(() => {
      alarmSilenceLongPressTriggeredRef.current = true
      alarmSilenceLongPressTimeoutRef.current = null
      silenceAlarm(600000)
    }, 800)
  }

  const finishAlarmSilencePress = () => {
    clearAlarmSilenceLongPress()
  }

  const handleAlarmSilenceClick = () => {
    if (alarmSilenceLongPressTriggeredRef.current) {
      alarmSilenceLongPressTriggeredRef.current = false
      return
    }
    silenceAlarm()
  }

  const copyDiagnostics = async () => {
    const historyFor = (key: string) => alarmHistoryRef.current[key] ?? { everTriggered: false, triggerCount: 0, firstTriggeredAt: null, lastTriggeredAt: null }
    const finiteVolumes = samples.map((sample) => sample.volume).filter(Number.isFinite)
    const waveformVolumeMin = finiteVolumes.length ? Math.min(...finiteVolumes) : null
    const waveformVolumeMax = finiteVolumes.length ? Math.max(...finiteVolumes) : null
    const alarmEvaluations = [
      { key: 'pressureLimit', label: 'Pressure limitation', priority: 'critical', value: eventMeasures.peakPressure, unit: 'cmH2O', limits: { high: alarmLimits.pressureLimit }, active: pressureLimitAlarmActive, history: historyFor('pressureLimit') },
      { key: 'pressure', label: 'Peak pressure', priority: 'critical', value: eventMeasures.peakPressure, unit: 'cmH2O', limits: { high: alarmLimits.peakPressure }, active: pressureAlarmActive, history: historyFor('pressure') },
      { key: 'minuteVentilation', label: 'Minute ventilation', priority: 'non-critical', value: measures.minuteVentilation, unit: 'L/min', limits: { low: alarmLimits.minuteVentilationMin, high: alarmLimits.minuteVentilationMax }, active: minuteVentilationLowAlarmActive || minuteVentilationHighAlarmActive, lowActive: minuteVentilationLowAlarmActive, highActive: minuteVentilationHighAlarmActive, history: { low: historyFor('minuteVentilationLow'), high: historyFor('minuteVentilationHigh') } },
      { key: 'tidalVolume', label: 'Expired tidal volume', priority: 'non-critical', value: tidalVolumeAlarmValue, unit: 'mL', limits: { low: alarmLimits.tidalVolumeMin, high: alarmLimits.tidalVolumeMax }, active: tidalVolumeLowAlarmActive || tidalVolumeHighAlarmActive, lowActive: tidalVolumeLowAlarmActive, highActive: tidalVolumeHighAlarmActive, history: { low: historyFor('tidalVolumeLow'), high: historyFor('tidalVolumeHigh') } },
      { key: 'respiratoryRate', label: 'Respiratory rate', priority: 'non-critical', value: eventMeasures.respiratoryRate, unit: '/min', limits: { low: alarmLimits.respiratoryRateMin, high: alarmLimits.respiratoryRateMax }, active: respiratoryRateLowAlarmActive || respiratoryRateHighAlarmActive, lowActive: respiratoryRateLowAlarmActive, highActive: respiratoryRateHighAlarmActive, history: { low: historyFor('respiratoryRateLow'), high: historyFor('respiratoryRateHigh') } },
      { key: 'apnea', label: 'Apnoea', priority: 'critical', value: latestBreathStart == null ? currentSimulationTime : currentSimulationTime - latestBreathStart, unit: 's since breath', limits: { high: alarmLimits.apneaTime }, active: apneaAlarmActive, history: historyFor('apnea') },
    ]
    const copied = await copyDiagnosticSnapshot({
      appVersion: APP_VERSION,
      simulation: { time: currentSimulationTime, paused: simulationPaused, waveformFrozen, activeMode, oxygenBoost: oxygenBoostActive, nebuliser, alarmSilenced },
      settings: {
        ventilator,
        effectiveVentilator,
        patientTarget: patient,
        patientEffective: effectivePatientRef.current,
        patientTransitionSeconds,
        patientTransition: patientTransitionRef.current,
        alarmLimits,
        waveformDisplay,
      },
      alarms: {
        apneaActive: apneaAlarmActive,
        pressureLimitActive: pressureLimitAlarmActive,
        highPressureActive: pressureAlarmActive,
        minuteVentilationLowActive: minuteVentilationLowAlarmActive,
        minuteVentilationHighActive: minuteVentilationHighAlarmActive,
        tidalVolumeLowActive: tidalVolumeLowAlarmActive,
        tidalVolumeHighActive: tidalVolumeHighAlarmActive,
        respiratoryRateLowActive: respiratoryRateLowAlarmActive,
        respiratoryRateHighActive: respiratoryRateHighAlarmActive,
        oxygenFailureActive,
        level: alarmLevel,
        labels: alarmLabels,
        onsets: alarmOnsets,
        evaluations: alarmEvaluations,
      },
      measurements: {
        peakPressureCmH2O: eventMeasures.peakPressure,
        expiredTidalVolumeMl: eventMeasures.tidalVolume,
        respiratoryRatePerMin: eventMeasures.respiratoryRate,
        peepCmH2O: measures.peep,
        meanPressureCmH2O: measures.meanPressure,
        minuteVentilationLMin: measures.minuteVentilation,
        endTidalCo2MmHg: endTidalCO2,
        spo2Percent: latestSample?.spo2 ?? null,
        measuredIERatio,
        totalPeepCmH2O: physiologyMeasurements.measuredPeep,
        autoPeepCmH2O: physiologyMeasurements.autoPeep,
        drivingPressureCmH2O: physiologyMeasurements.drivingPressure,
        alveolarTidalVolumeMl: physiologyMeasurements.alveolarTidalVolume,
        alveolarMinuteVentilationLMin: physiologyMeasurements.alveolarMinuteVentilation,
        totalDeadSpaceVolumeMl: physiologyMeasurements.totalDeadSpaceVolume,
        vdVt: physiologyMeasurements.vdVt,
      },
      waveformSummary: {
        visibleVolumeMinMl: waveformVolumeMin,
        visibleVolumeMaxMl: waveformVolumeMax,
        tidalVolumeAlarmSourceMl: tidalVolumeAlarmValue,
        tidalVolumeAlarmLimitsMl: { low: alarmLimits.tidalVolumeMin, high: alarmLimits.tidalVolumeMax },
      },
      cursor: { index: traceCursor, selectedSample: selectedSample ?? null },
    }, samples, waveformFrozen && frozenSamples ? 'frozen' : 'live', DT)
    setDiagnosticMenuOpen(false)
    setDiagnosticCopied(copied ? 'simulation' : null)
    if (copied) window.setTimeout(() => setDiagnosticCopied(null), 1800)
  }

  const copyScenarioDiagnostics = async () => {
    const copied = await copyScenarioLogs({
      role: teachingSession.role,
      sessionId: teachingSession.session?.id ?? null,
      sessionKey: teachingSession.session?.session_key ?? null,
      sessionStatus: teachingSession.session?.status ?? null,
      connection: teachingSession.connection,
      runtimeTransport: teachingSession.runtimeTransportKind,
      runtimeConnection: teachingSession.localRuntimeConnection,
      scenarioElapsedSeconds: scenarioElapsedTime,
      simulationPaused,
      simulationSpeed,
      candidateCount: teachingSession.members.filter((member) => member.role === 'candidate').length,
    })
    setDiagnosticMenuOpen(false)
    setDiagnosticCopied(copied ? 'scenario' : null)
    if (copied) window.setTimeout(() => setDiagnosticCopied(null), 1800)
  }

  const copyScenarioSnapshotDiagnostics = async () => {
    const active = dynamicScenarioDiagnostic
    const copied = await copyScenarioSnapshot({
      session: {
        role: teachingSession.role,
        status: teachingSession.session?.status ?? null,
        connection: teachingSession.connection,
        runtimeTransport: teachingSession.runtimeTransportKind,
        runtimeConnection: teachingSession.localRuntimeConnection,
        candidateCount: teachingSession.members.filter((member) => member.role === 'candidate').length,
      },
      runtime: {
        scenarioElapsedSeconds: scenarioElapsedTime,
        simulationPaused,
        simulationSpeed,
        stageElapsedSeconds: active ? Math.max(0, scenarioElapsedTime - active.stageStartedAtSeconds) : null,
        activeScenario: active,
      },
      currentAppliedScenario: currentInstructorScenario,
      physiologyMeasurements,
    })
    setDiagnosticMenuOpen(false)
    setDiagnosticCopied(copied ? 'scenario' : null)
    if (copied) window.setTimeout(() => setDiagnosticCopied(null), 1800)
  }

  const stopLocalOxygenBoost = () => {
    oxygenBoostDeadlineRef.current = null
    setOxygenBoost(false)
    setOxygenBoostSecondsRemaining(0)
  }

  const startLocalOxygenBoost = () => {
    recordScenarioAction('oxygen-flush')
    oxygenBoostDeadlineRef.current = Date.now() + 60_000
    setOxygenBoostSecondsRemaining(60)
    setOxygenBoost(true)
  }

  const toggleOxygenBoost = () => {
    if (oxygenBoost) stopLocalOxygenBoost()
    else startLocalOxygenBoost()
  }

  const startOxygenLongPress = () => {
    if (teachingSession.role !== 'instructor' || !teachingSession.session?.id) return
    oxygenLongPressTriggeredRef.current = false
    if (oxygenLongPressTimeoutRef.current != null) window.clearTimeout(oxygenLongPressTimeoutRef.current)
    oxygenLongPressTimeoutRef.current = window.setTimeout(() => {
      oxygenLongPressTimeoutRef.current = null
      oxygenLongPressTriggeredRef.current = true
      const next = !sharedOxygenFlush.active
      if (next) startLocalOxygenBoost()
      else stopLocalOxygenBoost()
      sharedOxygenFlush.setActive(next)
    }, 700)
  }

  const finishOxygenPress = () => {
    if (oxygenLongPressTimeoutRef.current != null) {
      window.clearTimeout(oxygenLongPressTimeoutRef.current)
      oxygenLongPressTimeoutRef.current = null
    }
  }

  const handleOxygenBoostClick = () => {
    if (oxygenLongPressTriggeredRef.current) {
      oxygenLongPressTriggeredRef.current = false
      return
    }
    if (teachingSession.role === 'instructor' && sharedOxygenFlush.active) {
      stopLocalOxygenBoost()
      sharedOxygenFlush.setActive(false)
      return
    }
    toggleOxygenBoost()
  }

  const toggleNebuliser = () => {
    setNebuliser((active) => {
      if (!active) recordScenarioAction('nebulisation')
      return !active
    })
  }

  useEffect(() => {
    if (teachingSession.role !== 'instructor' || !sharedOxygenFlush.active || oxygenBoost) return
    sharedOxygenFlush.setActive(false)
  }, [oxygenBoost, sharedOxygenFlush.active, sharedOxygenFlush.setActive, teachingSession.role])

  const resolvedArdsProfiles = useMemo(() => ({
    mild: { ...ARDS_PROFILES.mild, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.ArdsMild)?.values ?? {}) },
    moderate: { ...ARDS_PROFILES.moderate, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.ArdsModerate)?.values ?? {}) },
    severe: { ...ARDS_PROFILES.severe, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.ArdsSevere)?.values ?? {}) },
  }), [savedPatientProfiles])
  const resolvedPatientProfiles = useMemo(() => ({
    Normal: { ...PATIENT_PROFILES.Normal, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.Normal)?.values ?? {}) },
    ARDS: resolvedArdsProfiles.moderate,
    COPD: { ...PATIENT_PROFILES.COPD, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.COPD)?.values ?? {}) },
    Asthma: { ...PATIENT_PROFILES.Asthma, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.Asthma)?.values ?? {}) },
    Paed: { ...PATIENT_PROFILES.Paed, ...(savedPatientProfiles.find((row) => row.base_key === MV_PROFILE_KEYS.Paed)?.values ?? {}) },
  }), [savedPatientProfiles, resolvedArdsProfiles])
  const customPatientProfiles = useMemo(() => {
    const profiles = new Map<string, PatientSettings>()
    for (const row of savedPatientProfiles.filter((candidate) => !candidate.base_key)) {
      if (!profiles.has(row.name)) profiles.set(row.name, row.values)
    }
    return profiles
  }, [savedPatientProfiles])

  const oxygenBoostTimer = `0:${String(oxygenBoostSecondsRemaining).padStart(2, '0')}`
  const selectedProfileSettings = selectedPatientProfile === 'ARDS' && ardsSeverity !== 'off'
    ? resolvedArdsProfiles[ardsSeverity]
    : selectedPatientProfile != null
      ? (resolvedPatientProfiles[selectedPatientProfile as keyof typeof resolvedPatientProfiles] ?? customPatientProfiles.get(selectedPatientProfile) ?? null)
      : null
  const selectedPatientProfileModified = selectedProfileSettings != null
    ? !patientMatchesProfile(patient, selectedProfileSettings)
    : false
  const persistPatientProfile = (profile: string) => {
    setSelectedPatientProfile(profile)
    try { eduventPersistence.writeString('patient-preset', profile) } catch { /* optional UI preference */ }
  }
  const setArdsSeverityAndPersist = (severity: ArdsSeverity | 'off') => {
    setArdsSeverity(severity)
    try { eduventPersistence.writeString('ards-severity', severity) } catch { /* optional UI preference */ }
  }
  const applyPatientProfile = (profile: string) => {
    if (profile === 'ARDS') {
      const currentIndex = ARDS_SEVERITIES.indexOf(ardsSeverity as ArdsSeverity)
      const next = currentIndex < 0
        ? 'mild'
        : ARDS_SEVERITIES[(currentIndex + 1) % ARDS_SEVERITIES.length]
      setArdsSeverityAndPersist(next)
      persistPatientProfile('ARDS')
      setPatient({ ...resolvedArdsProfiles[next] })
      return
    }
    setArdsSeverityAndPersist('off')
    persistPatientProfile(profile)
    const nextProfile = resolvedPatientProfiles[profile as keyof typeof resolvedPatientProfiles] ?? customPatientProfiles.get(profile)
    if (nextProfile) setPatient({ ...nextProfile })
  }
  const resetVentilator = () => setVentilator({ ...initialVentilator })
  const resetPatientRespiratory = () => setPatient((current) => ({
    ...current,
    compliance: initialPatient.compliance,
    resistance: initialPatient.resistance,
    expiratoryResistance: initialPatient.expiratoryResistance,
    expiratoryFlowLimitation: initialPatient.expiratoryFlowLimitation,
    spontaneousRate: initialPatient.spontaneousRate,
    effort: initialPatient.effort,
    neuralInspiratoryTime: initialPatient.neuralInspiratoryTime,
    effortRisePercent: initialPatient.effortRisePercent,
    effortRelaxationPercent: initialPatient.effortRelaxationPercent,
    endExpiratoryOesophagealPressure: initialPatient.endExpiratoryOesophagealPressure,
  }))
  const resetPatientPhysiology = () => setPatient((current) => ({
    ...current,
    sex: initialPatient.sex,
    heightCm: initialPatient.heightCm,
    oxygenConsumption: initialPatient.oxygenConsumption,
    frc: initialPatient.frc,
    shuntFraction: initialPatient.shuntFraction,
    maxSpO2: initialPatient.maxSpO2,
    co2Production: initialPatient.co2Production,
    vdVt: initialPatient.vdVt,
  }))
  const isHoldKey = (key: string) => key === ' ' || key === 'Enter'

  const remoteLearner = new URLSearchParams(location.search).has('assignment')
  const pause = usePauseGate(simulationPaused, teachingSession.role === 'candidate' || remoteLearner,
    JSON.stringify(['mv', teachingSession.session?.id, teachingSession.role]), true, remoteLearner)
  const eduventDiagnosticActions: SimulationDiagnosticAction[] = [
    { id: 'simulation', label: 'Simulation Logs', description: 'Settings, alarms and visible waveform', onSelect: copyDiagnostics },
    { id: 'snapshot', label: 'Scenario Debug Snapshot', description: 'Complete scenario, current stage/state and recent events', onSelect: copyScenarioSnapshotDiagnostics },
    { id: 'scenario', label: 'Scenario Logs', description: 'Teaching-session and scenario runtime events', onSelect: copyScenarioDiagnostics },
  ]

  return (
    <PauseContext.Provider value={pause.gate}>
    <main {...pause.handlers} className="app-shell">
      <TeachingCandidateOverlay
        role={teachingSession.role}
        prompt={teachingPrompts.activePrompt}
        myResponse={teachingPrompts.myResponse}
        busy={teachingPrompts.busy}
        error={teachingPrompts.error}
        onSubmit={teachingPrompts.submitResponse}
      />
      <PhysiologyMeasurementsDialog open={measurementsOpen} measurements={displayedPhysiologyMeasurements} oesophagealEnabled={oesophagealMonitoringEnabled} onClose={() => setMeasurementsOpen(false)} />
      <SimulationAboutDialog
        open={aboutOpen}
        productLabel="EDUVENT"
        title="Mechanical Ventilation Simulator"
        description="An interactive mechanical ventilation simulator for education and training."
        version={APP_VERSION}
        onClose={() => setAboutOpen(false)}
        wakeLock={screenWakeLock}
        diagnostics={eduventDiagnosticActions}
      />
      <SimulationTopBar
        brandKicker="EDUVENT"
        title="Mechanical Ventilation Simulator"
        simulationPaused={simulationPaused}
        simulationSpeed={simulationSpeed}
        elapsedSeconds={displayedScenarioElapsedTime}
        onPausedChange={setSimulationPaused}
        onSpeedChange={(speed) => setSimulationSpeed(speed as SimulationSpeed)}
        speedOptions={SIMULATION_SPEEDS}
        controlsControlledByInstructor={teachingSession.role === 'candidate'}
        statusText={simulationPaused ? 'SIMULATION PAUSED' : 'SIMULATION ACTIVE'}
        version={APP_VERSION}
        onAbout={() => setAboutOpen(true)}
        rightActions={(
          <>
            <InstructorAccountControls
              role={teachingSession.role}
              sessionId={teachingSession.session?.id ?? null}
              currentScenario={currentInstructorScenario}
              sessionAlarms={sessionAlarms}
              readTransition={() => ({ stage: stageOrigin.current, manual: captureRamp(patientTransitionRef.current, scenarioClockOriginRef.current) })}
              onLoadScenario={loadInstructorScenario}
              simulationPaused={simulationPaused}
              onSimulationPausedChange={setSimulationPaused}
              speed={simulationSpeed}
              setSpeed={speed => { if (isSimulationSpeed(speed)) setSimulationSpeed(speed) }}
              physiologyMeasurements={physiologyMeasurements}
              scenarioElapsedSeconds={scenarioElapsedTime}
              sessionMembers={teachingSession.members}
              runtimeHost={dynamicScenarioRuntimeHost}
              onStartInstructorSession={startInstructorSession}
              onDisplayContext={setDisplayContext}
              displayDefaults={defaultWaveforms}
              onAccountConnectionChange={setInstructorAccountConnected}
              onDynamicScenarioStarted={() => { setActiveStaticScenarioName(null); setControlTab('teaching') }}
              onStaticScenarioLoaded={(name) => { setActiveStaticScenarioName(name); setControlTab('teaching') }}
              onScenarioDiagnosticChange={setDynamicScenarioDiagnostic}
              scenarioActionEvent={scenarioActionEvent}
            />
            {teachingSession.role === 'candidate' && (
              <CaseMediaPanel
                role={teachingSession.role}
                sessionId={teachingSession.session?.id ?? null}
                scenarioMediaIds={scenarioMediaIds}
                onScenarioMediaIdsChange={setScenarioMediaIds}
              />
            )}
            <SimulationDiagnosticsMenu actions={eduventDiagnosticActions} />
          </>
        )}
      />

      <SimulationWorkspaceShell
        displayLabel="Ventilator"
        controlsLabel="Controls"
        ariaLabel="EDUVENT workspace pages"
        displayPageClassName="mobile-page-ventilator"
        controlsPageClassName="mobile-page-settings"
        controlsVisible={candidateControlsVisible}
        allowSwipeFromCanvas
        display={(
        <SimulationConsoleShell
          ariaLabel="Mechanical ventilator"
          className="eduvent-console"
          header={<div className="console-mode-bar">
            <VentilatorModeControl
              settings={ventilator}
              onChange={setVentilator}
              disabled={teachingSession.candidateVentilatorLocked}
            />
            <div className="action-bar console-top-actions">
            {teachingSession.role !== 'candidate' && (
              <button
                type="button"
                className={`hardware-button icon-button teaching-laser-console-button ${teachingLaserEnabled ? 'active' : ''}`}
                onClick={displayControls.toggleLaser}
                title={teachingLaserEnabled ? 'Turn off laser pointer' : 'Laser pointer'}
                aria-label={teachingLaserEnabled ? 'Turn off laser pointer' : 'Laser pointer'}
                aria-pressed={teachingLaserEnabled}
              ><LaserPointerIcon /></button>
            )}
            <div className={`oxygen-enrichment-control ${oxygenBoostActive ? 'active' : ''}`}>
              <button
                className={`hardware-button oxygen-button ${oxygenBoostActive ? 'active amber' : ''} ${sharedOxygenFlush.active ? 'shared-oxygen' : ''}`}
                onClick={handleOxygenBoostClick}
                onPointerDown={startOxygenLongPress}
                onPointerUp={finishOxygenPress}
                onPointerCancel={finishOxygenPress}
                onPointerLeave={finishOxygenPress}
                onContextMenu={(event) => event.preventDefault()}
                title={sharedOxygenFlush.active
                  ? (teachingSession.role === 'instructor' ? 'Shared O₂ enrichment active — press to stop for everyone' : 'Instructor shared O₂ enrichment active; your local O₂ control remains independent')
                  : oxygenBoost ? 'O₂ enrichment active at 100% — press to cancel'
                    : teachingSession.role === 'instructor' && teachingSession.session?.id ? 'O₂ enrichment: press for local, hold for all screens'
                      : 'O₂ enrichment: 100% oxygen for 1 minute'}
                aria-label={sharedOxygenFlush.active
                  ? 'Shared O₂ enrichment active at 100 percent'
                  : oxygenBoost ? `O₂ enrichment active, ${oxygenBoostSecondsRemaining} seconds remaining. Press to cancel.`
                    : 'Start O₂ enrichment at 100 percent for 1 minute'}
              >O₂</button>
              {oxygenBoost && <span className="oxygen-enrichment-timer" aria-live="polite">{oxygenBoostTimer}</span>}
            </div>
            <button className={`hardware-button icon-button ${nebuliser ? 'active blue' : ''}`} onClick={toggleNebuliser} title="Nebuliser" aria-label="Nebuliser"><NebuliserIcon /></button>
            <div className="freeze-control-group">
              <button
                className={`hardware-button icon-button freeze-button ${waveformFrozen ? 'active' : ''} ${displayControls.sharedFrozen ? 'shared-freeze' : ''}`}
                onClick={handleFreezeClick}
                onPointerDown={startFreezeLongPress}
                onPointerUp={finishFreezePress}
                onPointerCancel={finishFreezePress}
                onPointerLeave={finishFreezePress}
                onContextMenu={(event) => event.preventDefault()}
                disabled={teachingSession.role === 'candidate' && displayControls.sharedFrozen}
                title={displayControls.sharedFrozen
                  ? (teachingSession.role === 'instructor' ? 'All screens frozen — press to resume all' : 'All screens frozen by instructor')
                  : (teachingSession.role === 'instructor' ? 'Press to freeze locally; hold to freeze instructor and candidate waveforms' : (waveformFrozen ? 'Resume waveforms' : 'Freeze waveforms'))}
                aria-label={displayControls.sharedFrozen ? 'All screens frozen' : (waveformFrozen ? 'Resume waveforms' : 'Freeze waveforms')}
              ><FreezeWaveformIcon /></button>
              {displayControls.sharedFrozen && <span className="shared-freeze-label">All screens frozen</span>}
            </div>
            <button
              className={`hardware-button hold-button ${inspiratoryHoldPressed ? 'active' : ''}`}
              disabled={waveformFrozen || simulationPaused || !manualHoldAvailable}
              title={!manualHoldAvailable ? 'Inspiratory hold is unavailable in this mode' : 'Press and hold for an inspiratory occlusion; release to freeze the trace'}
              onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); beginInspiratoryHold() }}
              onPointerUp={releaseInspiratoryHold}
              onPointerCancel={releaseInspiratoryHold}
              onKeyDown={(event) => { if (isHoldKey(event.key) && !event.repeat) { event.preventDefault(); beginInspiratoryHold() } }}
              onKeyUp={(event) => { if (isHoldKey(event.key)) { event.preventDefault(); releaseInspiratoryHold() } }}
            ><span className="hold-label-two-line"><span>Insp</span><span>Hold</span></span></button>
            <button
              className={`hardware-button hold-button ${expiratoryHoldPressed ? 'active' : ''}`}
              disabled={waveformFrozen || simulationPaused || activeMode === 'BIPAP'}
              title={activeMode === 'BIPAP' ? 'Expiratory hold is unavailable in BIPAP mode' : 'Press and hold for an end-expiratory occlusion; release to freeze the trace'}
              onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); beginExpiratoryHold() }}
              onPointerUp={releaseExpiratoryHold}
              onPointerCancel={releaseExpiratoryHold}
              onKeyDown={(event) => { if (isHoldKey(event.key) && !event.repeat) { event.preventDefault(); beginExpiratoryHold() } }}
              onKeyUp={(event) => { if (isHoldKey(event.key)) { event.preventDefault(); releaseExpiratoryHold() } }}
            ><span className="hold-label-two-line"><span>Exp</span><span>Hold</span></span></button>
            <button className="hardware-button icon-button measurements-button" type="button" onClick={() => setMeasurementsOpen(true)} title="Physiological measurements" aria-label="Open physiological measurements"><MeasurementsInfoIcon /></button>
            <button
              className={`hardware-button icon-button alarm-button alarm-silence-bottom ${alarmSilenced ? 'active' : ''}`}
              onClick={handleAlarmSilenceClick}
              onPointerDown={startAlarmSilenceLongPress}
              onPointerUp={finishAlarmSilencePress}
              onPointerCancel={finishAlarmSilencePress}
              onContextMenu={(event) => event.preventDefault()}
              title="Press to silence alarms for 2 minutes; hold for 10 minutes"
              aria-label="Silence alarm sound: press for 2 minutes, hold for 10 minutes"
            ><AlarmSilenceIcon /></button>
            </div>
          </div>}
          status={<div className="alarm-row">
            <div className="alarm-slot" aria-live="polite">
              <SharedAlarmBanner level={alarmLevel} labels={alarmLabels} silenced={alarmSilenced} />
            </div>
            <button className="mobile-alarm-limits-button" type="button" disabled={teachingSession.candidateAlarmsLocked} onClick={() => setAlarmDialogOpen(true)}>Alarm limits</button>
          </div>}
          display={<div className="screen-body teaching-laser-target">
            <TeachingLaserPointerSurface
              managedClock
              role={teachingSession.role}
              sessionId={teachingSession.session?.id ?? null}
              enabled={teachingLaserEnabled}
              onEnabledChange={setTeachingLaserEnabled}
              onSharedMetricsChange={setTeachingLaserMetrics}
            />
            {alarmDialogOpen && (
              <div className="alarm-dialog-backdrop" onClick={() => setAlarmDialogOpen(false)}>
                <section className="alarm-dialog" role="dialog" aria-modal="true" aria-label="Alarm limits" onClick={(event) => event.stopPropagation()}>
                  <div className="alarm-dialog-title"><strong>Alarm limits</strong><button type="button" onClick={() => setAlarmDialogOpen(false)}>×</button></div>
                  <div className="alarm-slider-grid six-alarm-grid">
                    <label className="alarm-slider-card critical-alarm-card pressure-limit-card">
                      <span>Pressure limitation</span>
                      <small className="alarm-priority">Critical safety limit</small>
                      <strong>{alarmLimits.pressureLimit} <small>cmH₂O</small></strong>
                      <div className="vertical-slider-wrap">
                        <em>60</em>
                        <input className="vertical-alarm-slider" type="range" min="5" max="60" step="1" value={alarmLimits.pressureLimit} onChange={(event) => {
                          const pressureLimit = Number(event.target.value)
                          setAlarmLimits((current) => ({ ...current, pressureLimit, peakPressure: Math.min(current.peakPressure, pressureLimit) }))
                        }} />
                        <em>5</em>
                      </div>
                    </label>
                    <label className="alarm-slider-card critical-alarm-card">
                      <span>Peak pressure</span>
                      <small className="alarm-priority">Critical</small>
                      <strong>{alarmLimits.peakPressure} <small>cmH₂O</small></strong>
                      <div className="vertical-slider-wrap">
                        <em>60</em>
                        <input className="vertical-alarm-slider" type="range" min="0" max="60" step="1" value={alarmLimits.peakPressure} onChange={(event) => setAlarmLimits((current) => ({ ...current, peakPressure: Math.min(Number(event.target.value), current.pressureLimit) }))} />
                        <em>0</em>
                      </div>
                    </label>
                    <VerticalDualAlarmSlider label="Minute ventilation" unit="L/min" min={0} max={20} step={0.5} low={alarmLimits.minuteVentilationMin} high={alarmLimits.minuteVentilationMax} onLowChange={(value) => setAlarmLimits((current) => ({ ...current, minuteVentilationMin: Math.min(value, current.minuteVentilationMax) }))} onHighChange={(value) => setAlarmLimits((current) => ({ ...current, minuteVentilationMax: Math.max(value, current.minuteVentilationMin) }))} />
                    <VerticalDualAlarmSlider label="Tidal volume" unit="mL" min={0} max={1000} step={10} low={alarmLimits.tidalVolumeMin} high={alarmLimits.tidalVolumeMax} onLowChange={(value) => setAlarmLimits((current) => ({ ...current, tidalVolumeMin: Math.min(value, current.tidalVolumeMax) }))} onHighChange={(value) => setAlarmLimits((current) => ({ ...current, tidalVolumeMax: Math.max(value, current.tidalVolumeMin) }))} />
                    <VerticalDualAlarmSlider label="Respiratory rate" unit="/min" min={0} max={40} step={1} low={alarmLimits.respiratoryRateMin} high={alarmLimits.respiratoryRateMax} onLowChange={(value) => setAlarmLimits((current) => ({ ...current, respiratoryRateMin: Math.min(value, current.respiratoryRateMax) }))} onHighChange={(value) => setAlarmLimits((current) => ({ ...current, respiratoryRateMax: Math.max(value, current.respiratoryRateMin) }))} />
                    <label className="alarm-slider-card critical-alarm-card">
                      <span>Apnoea time</span>
                      <small className="alarm-priority">Critical</small>
                      <strong>{alarmLimits.apneaTime} <small>s</small></strong>
                      <div className="vertical-slider-wrap">
                        <em>120</em>
                        <input className="vertical-alarm-slider" type="range" min="15" max="120" step="5" value={alarmLimits.apneaTime} onChange={(event) => setAlarmLimits((current) => ({ ...current, apneaTime: Number(event.target.value) }))} />
                        <em>15</em>
                      </div>
                    </label>
                  </div>
                  <AlarmLimitActions
                    resetDisabled={teachingSession.candidateAlarmsLocked || alarmResetLocked(teachingSession.role, teachingSession.runtimeMode)}
                    onReset={sessionAlarms.reset}
                    onClose={() => setAlarmDialogOpen(false)}
                  />
                </section>
              </div>
            )}

            <div className={`waveforms ${waveformDisplay.fourth ? 'four-traces' : ''}`}>
              <Waveform samples={samples} signal="pressure" label="Paw" unit="cmH₂O" min={0} max={45} accent="#f6df63" frozen={waveformFrozen} cursorIndex={traceCursor} onCursorChange={setTraceCursor} showTime showSimvSyncWindow={ventilator.showSimvSyncWindow} showPatientEffortMarkers={patientEffortVisible} />
              <Waveform samples={samples} signal="flow" label="Flow" unit="L/min" min={-80} max={80} accent="#69d8f1" frozen={waveformFrozen} cursorIndex={traceCursor} onCursorChange={setTraceCursor} />

              <div className="waveform-options-bar">
                <label>
                  <span>Trace 3</span>
                  <select value={waveformDisplay.third} disabled={teachingSession.candidateWaveformsLocked} onChange={(event) => setWaveformDisplay((current) => ({ ...current, third: event.target.value as OptionalWaveform }))}>
                    {candidateWaveformOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                {waveformDisplay.fourth ? (
                  <>
                    <label>
                      <span>Trace 4</span>
                      <select value={waveformDisplay.fourth} disabled={teachingSession.candidateWaveformsLocked} onChange={(event) => setWaveformDisplay((current) => ({ ...current, fourth: event.target.value as OptionalWaveform }))}>
                        {candidateWaveformOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                      </select>
                    </label>
                    <button type="button" disabled={teachingSession.candidateWaveformsLocked} onClick={() => setWaveformDisplay((current) => ({ ...current, fourth: null }))}>− 4th trace</button>
                  </>
                ) : (
                  <button type="button" disabled={teachingSession.candidateWaveformsLocked} onClick={() => setWaveformDisplay((current) => ({ ...current, fourth: current.third === 'volume' ? 'co2' : 'volume' }))}>+ 4th trace</button>
                )}
              </div>

              {(() => {
                const config = waveformConfig[waveformDisplay.third]
                return <Waveform samples={samples} signal={waveformDisplay.third} label={config.label} unit={config.unit} min={config.min} max={config.max} accent={config.accent} frozen={waveformFrozen} cursorIndex={traceCursor} onCursorChange={setTraceCursor} />
              })()}
              {waveformDisplay.fourth && (() => {
                const config = waveformConfig[waveformDisplay.fourth]
                return <Waveform samples={samples} signal={waveformDisplay.fourth} label={config.label} unit={config.unit} min={config.min} max={config.max} accent={config.accent} frozen={waveformFrozen} cursorIndex={traceCursor} onCursorChange={setTraceCursor} />
              })()}
            </div>

            <aside className="metrics-panel" aria-label="Measured values">
              <div className="metrics-actions">
                <button className="metrics-alarm-limits" type="button" disabled={teachingSession.candidateAlarmsLocked} onClick={() => setAlarmDialogOpen(true)} title={teachingSession.candidateAlarmsLocked ? 'Alarm limits controlled by instructor' : 'Set alarm limits'}>Alarm limits</button>
              </div>
              <Metric label="Ppeak" value={teachingMetric('Ppeak')?.value ?? eventMeasures.peakPressure.toFixed(0)} unit={teachingMetric('Ppeak')?.unit ?? 'cmH₂O'} alarmLevel={teachingMetric('Ppeak')?.className.includes('metric-alarm-red') ? 'red' : teachingMetric('Ppeak')?.className.includes('metric-alarm-yellow') ? 'yellow' : ppeakMetricAlarm} />
              <Metric label="VTe" value={teachingMetric('VTe')?.value ?? (tidalVolumeDisplayAvailable ? eventMeasures.tidalVolume.toFixed(0) : '-')} unit={teachingMetric('VTe')?.unit ?? (tidalVolumeDisplayAvailable ? 'mL' : '')} alarmLevel={teachingMetric('VTe')?.className.includes('metric-alarm-red') ? 'red' : teachingMetric('VTe')?.className.includes('metric-alarm-yellow') ? 'yellow' : tidalVolumeMetricAlarm} />
              <Metric label="RR" value={teachingMetric('RR')?.value ?? eventMeasures.respiratoryRate.toFixed(0)} unit={teachingMetric('RR')?.unit ?? '/min'} alarmLevel={teachingMetric('RR')?.className.includes('metric-alarm-red') ? 'red' : teachingMetric('RR')?.className.includes('metric-alarm-yellow') ? 'yellow' : respiratoryRateMetricAlarm} />
              <Metric label="MV" value={teachingMetric('MV')?.value ?? measures.minuteVentilation.toFixed(1)} unit={teachingMetric('MV')?.unit ?? 'L/min'} alarmLevel={teachingMetric('MV')?.className.includes('metric-alarm-red') ? 'red' : teachingMetric('MV')?.className.includes('metric-alarm-yellow') ? 'yellow' : minuteVentilationMetricAlarm} />
              <Metric label="PEEP" value={teachingMetric('PEEP')?.value ?? measures.peep.toFixed(0)} unit={teachingMetric('PEEP')?.unit ?? 'cmH₂O'} />
              <Metric label="Pmean" value={teachingMetric('Pmean')?.value ?? (slowDisplayMeasurements.meanPressure == null ? '—' : slowDisplayMeasurements.meanPressure.toFixed(1))} unit={teachingMetric('Pmean')?.unit ?? 'cmH₂O'} />
              <Metric label="I:E measured" value={teachingMetric('I:E measured')?.value ?? (measuredIERatio == null ? '—' : `1:${measuredIERatio.toFixed(1)}`)} unit={teachingMetric('I:E measured')?.unit ?? ''} />
              <div className="metrics-spacer" aria-hidden="true" />
              <GasMetric
                etco2={teachingMetric('EtCO₂')?.value ?? (endTidalCO2 == null ? '-' : endTidalCO2.toFixed(0))}
                spo2={teachingMetric('SpO₂')?.value ?? (latestSample?.spo2 == null ? '—' : latestSample.spo2.toFixed(0))}
                spo2AlarmLevel={teachingMetric('SpO₂')?.className.includes('metric-alarm-red') ? 'red' : teachingMetric('SpO₂')?.className.includes('metric-alarm-yellow') ? 'yellow' : spo2MetricAlarm}
              />
              {waveformFrozen && selectedSample && <div className="cursor-hint">← → or drag trace cursor</div>}
            </aside>
          </div>}
          footer={<InteractiveVentilatorStrip
            settings={ventilator}
            onChange={setVentilator}
            disabled={teachingSession.candidateVentilatorLocked}
            fio2Override={effectiveVentilator.fio2}
            fio2BoostActive={oxygenBoostActive}
          />}
        />
        )}
        controls={(
        <SimulationControlFramework
          activeTab={controlTab}
          onTabChange={setControlTab}
          ariaLabel="EDUVENT controls"
          className="tabbed-control-panel"
          profiles={[...PATIENT_PROFILE_NAMES, ...savedPatientProfiles.filter((row) => !row.base_key).map((row) => row.name)].map((profile) => {
            const selected = selectedPatientProfile === profile
            const stateClass = selected ? (selectedPatientProfileModified ? 'profile-modified' : 'profile-selected') : ''
            return {
              id: profile,
              label: profile === 'ARDS' ? `ARDS · ${ardsSeverity === 'off' ? 'Off' : ardsSeverity[0].toUpperCase() + ardsSeverity.slice(1)}` : profile,
              active: selected,
              className: stateClass,
              disabled: teachingSession.candidatePatientLocked,
              title: profile === 'ARDS'
                ? `ARDS ${ardsSeverity === 'off' ? 'off' : ardsSeverity} · click for ${ardsSeverity === 'off' ? 'mild' : ardsSeverity === 'mild' ? 'moderate' : ardsSeverity === 'moderate' ? 'severe' : 'off'}`
                : selected && selectedPatientProfileModified ? `${profile} selected · settings modified` : `Apply ${profile} profile`,
              onSelect: applyPatientProfile,
            }
          })}
          tabs={[
            {
              id: 'vent' as const,
              label: 'Vent',
              locked: teachingSession.candidateVentilatorLocked,
              lockClassName: 'ventilator-settings-fieldset',
              content: <VentilatorControls collapsible={false} settings={ventilator} onChange={setVentilator} onReset={resetVentilator} fio2Override={effectiveVentilator.fio2} fio2BoostActive={oxygenBoostActive} />,
            },
            {
              id: 'patient' as const,
              label: 'Patient',
              locked: teachingSession.candidatePatientLocked,
              lockClassName: 'patient-settings-fieldset',
              content: <PatientControls view="patient" collapsible={false} settings={patient} onChange={setPatient} onReset={resetPatientRespiratory} onResetPhysiology={resetPatientPhysiology} transitionSeconds={patientTransitionSeconds} onTransitionSecondsChange={setPatientTransitionSeconds} showPatientEffort={patientEffortVisible} onShowPatientEffortChange={teachingSession.role === 'candidate' ? () => undefined : setShowPatientEffort} patientEffortLocked={teachingSession.role === 'candidate'} showSpO2Ceiling={teachingSession.role !== 'candidate'} />,
            },
            {
              id: 'physio' as const,
              label: 'Physio',
              locked: teachingSession.candidatePatientLocked,
              lockClassName: 'patient-settings-fieldset',
              content: <PatientControls view="physiology" collapsible={false} settings={patient} onChange={setPatient} onReset={resetPatientRespiratory} onResetPhysiology={resetPatientPhysiology} transitionSeconds={patientTransitionSeconds} onTransitionSecondsChange={setPatientTransitionSeconds} showPatientEffort={patientEffortVisible} onShowPatientEffortChange={teachingSession.role === 'candidate' ? () => undefined : setShowPatientEffort} patientEffortLocked={teachingSession.role === 'candidate'} showSpO2Ceiling={teachingSession.role !== 'candidate'} />,
            },
            {
              id: 'teaching' as const,
              label: 'Teaching',
              panelClassName: 'teaching-tab-pane',
              content: (
                <SharedTeachingTab
                  role={teachingSession.role}
                  instructorAuthenticated={instructorAccountConnected}
                  host={eduventTeachingHost}
                  sessionId={teachingSession.session?.id ?? null}
                  candidateCount={teachingSession.members.filter((member) => member.role === 'candidate').length}
                  sessionPanel={(
                    <EduventSessionPanel
                      role={teachingSession.role}
                      instructorAuthenticated={instructorAccountConnected}
                      simulatorExpanded={teachingSession.role === 'instructor'}
                      onSimulatorExpandedChange={() => undefined}
                      connection={teachingSession.connection}
                      localRuntimeConnection={teachingSession.localRuntimeConnection}
                      localRuntimeUrl={teachingSession.localRuntimeUrl}
                      runtimeTransportKind={teachingSession.runtimeTransportKind}
                      session={teachingSession.session}
                      simulationPaused={simulationPaused}
                      onSimulationPausedChange={setSimulationPaused}
                      members={teachingSession.members}
                      error={teachingSession.error}
                      recoverableInstructor={teachingSession.recoverableInstructor}
                      recoverableCandidate={teachingSession.recoverableCandidate}
                      currentScenario={currentInstructorScenario}
                      onLoadScenario={loadInstructorScenario}
                      onStartInstructor={startInstructorSession}
                      onResumeInstructor={teachingSession.resumeInstructor}
                      onJoinCandidate={teachingSession.joinCandidate}
                      onResumeCandidate={teachingSession.resumeCandidate}
                      onLeaveSession={teachingSession.leaveSession}
                      onEndInstructorSession={teachingSession.endInstructorSession}
                      onUpdatePolicy={teachingSession.updatePolicy}
                      onBroadcastNow={teachingSession.broadcastNow}
                    />
                  )}
                  scenarioMediaIds={scenarioMediaIds}
                  onScenarioMediaIdsChange={setScenarioMediaIds}
                  prompts={teachingPrompts}
                  library={teachingLibrary}
                  activeScenario={(dynamicScenarioDiagnostic || activeStaticScenarioName) ? (
                    <section className="teaching-active-scenario" aria-label="Active scenario">
                      <div className="teaching-active-scenario-heading">
                        <span>Active scenario</span>
                        <strong className={dynamicScenarioDiagnostic ? 'dynamic' : 'static'}>{dynamicScenarioDiagnostic ? 'Dynamic' : 'Static'}</strong>
                      </div>
                      <div className="teaching-active-scenario-body">
                        <strong>{dynamicScenarioDiagnostic?.scenarioName ?? activeStaticScenarioName}</strong>
                        {dynamicScenarioDiagnostic && <span>Stage {dynamicScenarioDiagnostic.stageIndex + 1}: {dynamicScenarioDiagnostic.stageName}</span>}
                      </div>
                    </section>
                  ) : null}
                  runtimeHost={<div ref={setDynamicScenarioRuntimeHost} className="teaching-scenario-runtime-host" />}
                  liveRoom={<SharedInstructorLiveRoom
                    role={teachingSession.role}
                    members={teachingSession.members}
                    storageKey="eduvent-instructor-live-room"
                    renderTelemetry={(member) => <ProductCandidateTelemetry product={getSimulationProduct('eduvent')} member={member} />}
                  />}
                />
              ),
            },
          ]}
          footer={<div className="disclaimer">Educational simulation only — not a medical device and not for clinical decision-making.</div>}
        />
        )}
      />
      {pause.toast}
    </main>
    </PauseContext.Provider>
  )
}
