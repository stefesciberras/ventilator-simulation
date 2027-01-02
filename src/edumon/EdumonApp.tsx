import { useSimulationMedia } from './useSimulationMedia'
import { PauseContext, usePauseGate } from '../teaching/pausedActions'
import { alarmResetLocked } from '../alarms/alarmSessionPolicy'
import { applyBannerPriorities } from '../configuration/alarmPin'
import { type DisplayPin } from '../configuration/display'
import { organisationDefaults } from '../configuration/organisationConfiguration'
import { useSessionAlarms } from '../configuration/useSessionAlarms'
import { supabase } from '../session/supabase'
import { useTeachingClock } from '../teaching/session/useTeachingClock'
import { captureRamp, prepareTransition, recoverRamp, type PatientRamp } from '../core/transitionRecovery.mjs'
import { initialLocalTransition, useLocalTransition } from '../core/useLocalTransition'
import { useLocalCheckpoint } from '../core/useLocalCheckpoint'
import { localRunScope } from '../core/localRunScope'
import { isLiveInstructorSessionMode } from '../core/runtimeModes'
import { captureLocalDrugs, restoreLocalDrugs } from '../edusim/actions/localDrugCheckpoint'
import { createSessionClock } from '../core/sessionClock.mjs'
import { lobbyPath, monitorLink, type SimulationLink } from '../session-management/simulationRoom'
import { validSnapshot, validMonitorPatient, validVitals, vitalInputs, withFiSevo, type CandidateSetting, type ScenarioRamp } from '../session-management/anaesthSnapshot.mjs'
import { FALLBACK_ANA_ACTIONS } from './EdumonActionsPanel'
import { edumonAlarmLimits, legacyAlarmLimits } from './alarmLimits.mjs'
import { alarmLogRun, recordStandaloneLimit } from './alarmLimitLog'
import { bindSimulation, projectSimulation } from './simulationScenario'
import { useAnaesthConnection } from '../session-management/useAnaesthConnection'
import { AnaesthSessionV2Preview, type SessionV2MonitorRuntime, type SessionV2RespiratoryRuntime, type SessionV2VentilatorChange, type SessionV2AlarmRuntime } from './AnaesthSessionV2Preview'
import { Profiler, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { waveformDiagnosticsEnabled, recordWaveformDiagnostic } from './v2WaveformDiagnostics'
import { EDUMON_APP_VERSION } from './appVersion'
import { DEFAULT_MONITOR_STATE, type MonitorPatientState, type MonitorSample } from './types'
import { generateMonitorSamples, measurementsFor, resetMonitorWaveformHistory, RHYTHM_LABELS } from './monitorEngine'
import { AnaesthV2WaveformRenderer } from './AnaesthV2WaveformRenderer'
import { SecondaryMonitorSurface } from '../components/SecondaryMonitorSurface'
import { EdumonTeachingLibraries } from './EdumonTeachingLibraries'
import { EdumonTopBar, type EdumonSimulationSpeed } from './EdumonTopBar'
import { depthKey, initialDepth, validDepth, withDepth, type DepthCheckpoint } from './depthRecovery'
import { depthFromMac, resolvedAnaestheticPhysiology } from './anaestheticPhysiology'
import { localBisScope, type BisSource } from './bisRecovery'
import { EdumonWorkspacePanel } from './EdumonWorkspacePanel'
import { LinkedWaveformFreeze } from './linkedWaveforms'
import { deriveNibpReading } from './EdumonNibpControl'
import { EdumonVentilatorControl } from './EdumonVentilatorControl'
import { captureScenarioEvents, restoreScenarioEvents } from './scenarioEvents'
import { useSessionDisplay } from '../configuration/useSessionDisplay'
import { setMonitorProfile } from './displayDefaults'
import { factoryDisplay } from '../configuration/displayPin.mjs'
import { readMonitorVisibility, restoreMonitorVisibility, validMonitorVisibility } from './monitorVisibility'
import { getCachedEdusimActionDefinition } from './actionLibrary'
import { ANAESTH_SCENARIO_MONITORING_CONTROLS } from './scenarioMonitoring'
import { setV2MonitorDisplayAuthority } from './monitorDisplayActions'
import { EDUMON_MODULES, moduleFromPath, type EdumonAuxiliaryMonitorId, type EdumonModuleDefinition } from './modules'
import { edumonAnaTeachingHost, edumonIcuTeachingHost } from '../teaching/hosts/edumon'
import { SimulationHardwareControls } from '../components/SimulationHardwareControls'
import { SimulationAboutDialog } from '../components/SimulationAboutDialog'
import { SimulationDiagnosticsMenu, type SimulationDiagnosticAction } from '../components/SimulationDiagnosticsMenu'
import { SimulationWorkspaceShell, useSimulationWorkspaceView } from '../components/SimulationWorkspaceShell'
import { SimulationConsoleShell } from '../components/SimulationConsoleShell'
import { useSimulationDisplayControls } from '../components/useSimulationDisplayControls'
import { useScreenWakeLock } from '../useScreenWakeLock'
import { SharedBasicSessionPanel, ProductCandidateTelemetry, buildProductInstructorDashboard, useProductTeachingSession, type ProductSessionRuntimeMode } from '../teaching/session'
import { useSharedAlarmController } from '../alarms/useSharedAlarmController'
import { SharedAlarmBanner } from '../alarms/SharedAlarmBanner'
import { DEFAULT_EDUMON_ALARM_LIMITS, evaluateEdumonAlarms, type EdumonAlarmLimits } from './alarmDefinitions'
import { EdumonAlarmLimitsDialog } from './EdumonAlarmLimitsDialog'
import { InstructorAccountButton, InstructorAccountDialog, useInstructorAccountAuth } from '../components/InstructorAccountAuth'
import { createEdumonAuthoringAdapter } from '../scenario-builder/modules/edumon/authoringAdapter'
import { executionDocument, scenarioCapabilities } from '../teaching/scenario/executionDocument'
import { useTeachingScenarioRuntime, type TeachingScenarioTransition } from '../teaching/scenario/runtimeCore'
import { createEdumonScenarioRuntimeAdapter, type EdumonScenarioRuntimeContext } from './scenarioAdapter'
import type { StandaloneBinding } from '../teaching/scenario/standalone'
import type { EdumonScenarioSnapshot, EdumonScenarioTrigger, EdumonStoredScenario } from './scenarioTypes'
import { TeachingCandidateOverlay, TeachingLaserPointerSurface, TeachingMediaCandidateOverlay, useTeachingMediaPresentation, useTeachingPrompts } from '../teaching'
import { useProductScenarioLibrary } from '../teaching/scenario/useProductScenarioLibrary'
import { SharedScenarioRuntimePanel } from '../teaching/scenario/SharedScenarioRuntimePanel'
import { useSharedSelfDirectedScenario } from '../teaching/scenario/useSharedSelfDirectedScenario'
import { createSimulationPersistence } from '../core/SimulationPersistence'
import { copySimulationDiagnostic } from '../core/SimulationDiagnostics'
import { LOPPJUSIM_OPEN_SESSIONS_EVENT, LOPPJUSIM_SIMULATION_RESET_EVENT } from '../core/platformEvents'
import { getSimulationProduct } from '../core/products'
import { autoscaleWaveformSamples, type WaveformAutoscaleOptions } from '../core/WaveformAutoscale'
import type { EdumonTeachingState } from './teachingState'
import { getActionRuntimeSimulationTime, getActionRuntimeLog, subscribeToActionRuntime, clearActionRuntime, clearActionRuntimeLog } from '../edusim/actions/ActionRuntime'
import { retainScenarioTracks, resolveScenarioRamp, interpolateScenarioRamp, buildEdumonScenarioStageTarget, interpolateEdumonScenarioPatientTransition, type EdumonScenarioPatientTransition } from './scenarioRegistry'
import './edumon.css'
import './edumon-console-parity.css'

const TRACE_WINDOW_SECONDS = 8
const SAMPLE_RATE = 100
const EDUMON_PATIENT_TRANSITION_STORAGE_KEY = 'edumon.patient-transition-seconds'

type TraceKey = 'ecg' | 'arterialPressure' | 'pleth'

interface TraceSpec {
  key: TraceKey
  label: string
  unit: string
  className: string
  scaleDecimals: number
  autoscale: WaveformAutoscaleOptions
}

const TRACE_SPECS: TraceSpec[] = [
  { key: 'ecg', label: 'ECG II', unit: 'mV', className: 'ecg', scaleDecimals: 1, autoscale: { fallbackMin: -0.8, fallbackMax: 1.6, paddingFraction: 0.08, minimumSpan: 1.2, roundTo: 0.1 } },
  { key: 'arterialPressure', label: 'ART', unit: 'mmHg', className: 'art', scaleDecimals: 0, autoscale: { fallbackMin: 30, fallbackMax: 130, paddingFraction: 0.06, minimumSpan: 100, roundTo: 10, hardMin: 30 } },
  { key: 'pleth', label: 'SpO₂', unit: '', className: 'spo2', scaleDecimals: 1, autoscale: { fallbackMin: 0, fallbackMax: 1.2, paddingFraction: 0, minimumSpan: 1.2, roundTo: 0, hardMin: 0, hardMax: 1.2 } },
]

function TraceCanvas({ samples, spec }: { samples: MonitorSample[]; spec: TraceSpec }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const scale = useMemo(() => spec.key === 'pleth'
    ? { min: spec.autoscale.fallbackMin, max: spec.autoscale.fallbackMax }
    : autoscaleWaveformSamples(samples, (sample) => sample[spec.key], spec.autoscale), [samples, spec])

  useEffect(() => {
    const measuring = waveformDiagnosticsEnabled()
    const paintStarted = measuring ? performance.now() : 0
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return

    const rect = canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    const pixelWidth = Math.max(1, Math.round(rect.width * ratio))
    const pixelHeight = Math.max(1, Math.round(rect.height * ratio))
    // Assigning width/height clears and reallocates the canvas even if the
    // dimensions are unchanged. Doing so on every waveform frame amplifies
    // periodic v2 snapshot work into visible display hitches.
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight
    context.setTransform(ratio, 0, 0, ratio, 0, 0)

    const width = rect.width
    const height = rect.height
    context.clearRect(0, 0, width, height)

    context.strokeStyle = 'rgba(255,255,255,0.055)'
    context.lineWidth = 1
    for (let column = 1; column < 8; column += 1) {
      const x = (width * column) / 8
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke()
    }
    for (let row = 1; row < 4; row += 1) {
      const y = (height * row) / 4
      context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke()
    }

    if (!samples.length) return
    const range = Math.max(0.001, scale.max - scale.min)
    const toY = (value: number) => height - ((value - scale.min) / range) * height

    context.strokeStyle = getComputedStyle(canvas).color
    context.lineWidth = spec.key === 'ecg' ? 1.8 : 2.1
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.beginPath()
    samples.forEach((sample, index) => {
      const x = (index / Math.max(1, samples.length - 1)) * width
      const y = Math.max(1, Math.min(height - 1, toY(sample[spec.key])))
      if (index === 0) context.moveTo(x, y)
      else context.lineTo(x, y)
    })
    context.stroke()
    if (measuring) {
      const paintMs = performance.now() - paintStarted
      if (paintMs > 8) recordWaveformDiagnostic('slow-canvas-paint', {
        trace: spec.key, paintMs: Math.round(paintMs * 10) / 10, samples: samples.length,
      })
    }
  }, [samples, spec, scale.min, scale.max])

  return (
    <div className={`edumon-trace edumon-trace-${spec.className} waveform-card`}>
      <div className="edumon-trace-label waveform-label"><strong>{spec.label}</strong>{spec.unit && <span>{spec.unit}</span>}</div>
      <canvas ref={canvasRef} aria-label={`${spec.label} waveform`} />
      <div className="waveform-scale" aria-hidden="true"><span>{scale.max.toFixed(spec.scaleDecimals)}</span><span>{scale.min.toFixed(spec.scaleDecimals)}</span></div>
    </div>
  )
}

function ValuePanel({ label, value, unit, detail, className }: { label: string; value: string; unit?: string; detail?: string; className: string }) {
  return (
    <div className={`edumon-value-panel edumon-value-${className} metric`}>
      <span className="edumon-value-label">{label}</span>
      <strong className="edumon-value-main">{value}</strong>
      {unit && <small className="edumon-value-unit">{unit}</small>}
      {detail && <div className="edumon-value-detail">{detail}</div>}
    </div>
  )
}

/** The monitor footer is still mounted as display state in Instructor View.
 * Do not mount two live ventilator controllers against one patient runtime.
 */
function EdumonMonitorVentilatorStrip({ linkedSimulation, patientState, onPatientStateChange, onVentilatorInput, v2RespiratoryState, onV2VentilatorChange }: {
  linkedSimulation: boolean
  patientState: MonitorPatientState
  onPatientStateChange: (state: MonitorPatientState) => void
  onVentilatorInput?: (change: CandidateSetting) => void
  v2RespiratoryState?: SessionV2RespiratoryRuntime
  onV2VentilatorChange?: (change: SessionV2VentilatorChange) => void
}) {
  const view = useSimulationWorkspaceView()
  if (view !== 'monitor') return null
  return <EdumonVentilatorControl linkedSimulation={linkedSimulation} patientState={patientState} onPatientStateChange={onPatientStateChange}
    onVentilatorInput={onVentilatorInput} v2RespiratoryState={v2RespiratoryState} onV2VentilatorChange={onV2VentilatorChange} />
}

function EdumonLanding() {
  return (
    <main className="edumon-page edumon-landing">
      <section className="edumon-module-picker">
        <div className="edumon-module-picker-heading">
          <span>EDUSIM monitoring platform</span>
          <h1>EDUMON</h1>
          <p>Select the clinical monitor environment. Both modules share the same patient, waveform, teaching and scenario foundations.</p>
        </div>
        <div className="edumon-module-cards">
          {Object.values(EDUMON_MODULES).map((module) => (
            <a key={module.id} className="edumon-module-card" href={`/edumon/${module.id}`}>
              <span>{module.id === 'ana' ? 'ANA' : 'ICU'}</span>
              <strong>{module.productName}</strong>
              <p>{module.subtitle}</p>
              <div>{module.id === 'ana' ? 'Anaesthetic gases · MAC · BIS / TOF' : 'ICP / CPP · CVP · advanced ICU monitoring'}</div>
            </a>
          ))}
        </div>
      </section>
      <div className="edumon-version">EDUMON v{EDUMON_APP_VERSION}</div>
    </main>
  )
}

function GasMonitorPreview() {
  return (
    <div className="edumon-extra-monitor-grid edumon-gas-monitor">
      <div><span>FiO₂</span><strong>50</strong><small>%</small></div>
      <div><span>EtO₂</span><strong>44</strong><small>%</small></div>
      <div><span>EtSevo</span><strong>1.8</strong><small>%</small></div>
      <div><span>FiSevo</span><strong>2.0</strong><small>%</small></div>
      <div className="wide"><span>MAC</span><strong>0.9</strong><small>age adjusted · preview</small></div>
      <p className="wide">Gas physiology and live analyser waveforms are deliberately not implemented yet.</p>
    </div>
  )
}

function NeuroMonitorPreview({ map }: { map: number | null }) {
  const icp = 14
  const cpp = map == null ? null : Math.max(0, map - icp)
  return (
    <div className="edumon-extra-monitor-grid edumon-neuro-monitor">
      <div><span>ICP</span><strong>{icp}</strong><small>mmHg</small></div>
      <div><span>CPP</span><strong>{cpp ?? '—'}</strong><small>mmHg</small></div>
      <div className="wide edumon-placeholder-waveform" aria-label="ICP waveform placeholder"><i /><i /><i /><i /><i /><i /></div>
      <p className="wide">CPP is derived from the current monitor MAP minus ICP. The dedicated ICP waveform engine will be added later.</p>
    </div>
  )
}

function monitorDefinitions(moduleId: string) {
  const environment = moduleId === 'icu' ? 'edumon-icu' : 'edumon-ana'
  return ANAESTH_SCENARIO_MONITORING_CONTROLS.flatMap(({ actionId }) => {
    const definition = getCachedEdusimActionDefinition(actionId, environment) ??
      (moduleId === 'ana' ? FALLBACK_ANA_ACTIONS.find(d => d.id === actionId) : undefined)
    return definition ? [definition] : []
  })
}

function interpolateMonitorPatientState(from: MonitorPatientState, to: MonitorPatientState, fraction: number): MonitorPatientState {
  const f = Math.max(0, Math.min(1, fraction))
  const lerp = (a: number, b: number) => a + (b - a) * f
  return { rhythm: f < 0.5 ? from.rhythm : to.rhythm, heartRate: lerp(from.heartRate, to.heartRate), systolicPressure: lerp(from.systolicPressure, to.systolicPressure), diastolicPressure: lerp(from.diastolicPressure, to.diastolicPressure), spo2: lerp(from.spo2, to.spo2), peripheralPerfusion: lerp(from.peripheralPerfusion, to.peripheralPerfusion) }
}

type MonitorRamp = PatientRamp<MonitorPatientState>

// Resolve linked targets before generating the next frame. The previous target is
// the starting point unless a running ramp has already moved the patient away from it.
function linkedPatientRamp(previous: MonitorPatientState, current: MonitorRamp | null,
  target: MonitorPatientState, duration: number, time: number): MonitorRamp | null {
  if (duration <= 0) return null
  const running = current && time < current.start + current.duration ? current : null
  if (previous === target) return running
  if (previous.heartRate === target.heartRate && previous.systolicPressure === target.systolicPressure &&
      previous.diastolicPressure === target.diastolicPressure && previous.spo2 === target.spo2 &&
      previous.peripheralPerfusion === target.peripheralPerfusion && previous.rhythm === target.rhythm) {
    // Gas, respiratory and other settings apply immediately without restarting a ramp.
    return running ? { ...running, to: target } : null
  }
  const from = running
    ? interpolateMonitorPatientState(running.from, running.to, (time - running.start) / running.duration)
    : previous
  return { from, to: target, start: time, duration }
}

function TrendsPreview() {
  return (
    <div className="edumon-trends-preview">
      <div className="edumon-trend-line"><span>HR</span><i style={{ width: '72%' }} /></div>
      <div className="edumon-trend-line"><span>MAP</span><i style={{ width: '64%' }} /></div>
      <div className="edumon-trend-line"><span>SpO₂</span><i style={{ width: '91%' }} /></div>
      <p>The modal is reusable for extra monitor pages as well as teaching media.</p>
    </div>
  )
}

function EdumonMonitor({ module, link }: { module: EdumonModuleDefinition; link: SimulationLink | null }) {
  const following = link?.role === 'candidate'
  const productId = module.id === 'ana' ? 'anaesth' : 'icu'
  const persistence = useMemo(() => createSimulationPersistence(productId), [productId])
  const onV2Profile = (id: string, phase: string, actualDuration: number,
    baseDuration: number, startTime: number, commitTime: number) => {
    // This callback runs on every React commit. Keep capture thresholded so
    // diagnostics do not flood the bounded event buffer.
    if (!v2PreviewEnabled || !waveformDiagnosticsEnabled() || actualDuration < 4) return
    recordWaveformDiagnostic('react-commit', {
      component: id, phase,
      actualDurationMs: Math.round(actualDuration * 10) / 10,
      baseDurationMs: Math.round(baseDuration * 10) / 10,
      commitAtMs: Math.round(commitTime * 10) / 10,
      renderToCommitMs: Math.round((commitTime - startTime) * 10) / 10,
    })
  }
  const v2PreviewEnabled = module.id === 'ana' && new URLSearchParams(window.location.search).get('sessionV2Preview') === '1'
  const [startup] = useState(() => link || v2PreviewEnabled ? undefined : initialDepth(productId, TRACE_WINDOW_SECONDS))
  const [localTransition] = useState(() => link || v2PreviewEnabled ? undefined
    : initialLocalTransition(productId, validMonitorPatient))
  const [patientState, setPatientState] = useState<MonitorPatientState>(() => {
    const target = localTransition?.target ?? DEFAULT_MONITOR_STATE
    return startup ? withDepth(target, startup) : target
  })
  const autoDepth = useRef(startup?.autoDepth ?? null)
  const [v2EtSevo, setV2EtSevo] = useState<number | null>(null)
  const [v2RespiratoryState, setV2RespiratoryState] = useState<SessionV2RespiratoryRuntime>({
    estimatedEtCo2MmHg: null, spo2Percent: null, respiratoryRate: null, tidalVolumeMl: null, simulationTime: null,
    clockRunning: false, clockSpeed: 1, expiratoryResistanceCmH2OLs: null,
    peakAirwayPressureCmH2O: null,
  })
  const [v2MonitorState, setV2MonitorState] = useState<SessionV2MonitorRuntime>({ measuredHeartRate: null, bisValue: null, simulationTime: null, tofReading: null })
  const v2TofRequestRef = useRef<(() => void) | null>(null)
  const v2VentilatorRequestRef = useRef<((change: SessionV2VentilatorChange) => void) | null>(null)
  const v2AlarmRequestRef = useRef<((type: string, payload: object) => void) | null>(null)
  const [v2AlarmState, setV2AlarmState] = useState<SessionV2AlarmRuntime | null>(null)
  const [patientTransitionSeconds, setPatientTransitionSeconds] = useState<number>(() => {
    if (localTransition) return localTransition.ramp.duration
    if (typeof window === 'undefined') return 0
    const stored = persistence.readNumber('patient-transition-seconds', 0, [EDUMON_PATIENT_TRANSITION_STORAGE_KEY])
    return [0, 5, 10, 30, 60].includes(stored) ? stored : 0
  })
  const [initialTransition] = useState(() => localTransition && prepareTransition(localTransition.ramp, patientState,
    localTransition.time, validMonitorPatient, interpolateMonitorPatientState))
  const effectivePatientRef = useRef<MonitorPatientState>(initialTransition?.effective ?? { ...DEFAULT_MONITOR_STATE })
  const previousTarget = useRef(patientState)
  const restoringManual = useRef(false)
  const patientTransitionRef = useRef<MonitorRamp | null>(initialTransition?.ramp ?? null)
  const acceptedRoomPatient = useRef(false)
  const scenarioPatientBaselineRef = useRef<MonitorPatientState>({ ...DEFAULT_MONITOR_STATE })
  const scenarioActionBaselineRef = useRef<Record<string, number>>({})
  const simulationPausedRef = useRef(false)
  const simulationSpeedRef = useRef<EdumonSimulationSpeed>(1)
  const linkedScenarioRef = useRef<ScenarioRamp | null>(null)
  const scenarioTransitionRef = useRef<EdumonScenarioPatientTransition | null>(null)
  const [localRecoveryTime, setLocalRecoveryTime] = useState<number>()
  const [elapsed, setElapsed] = useState(localTransition?.time ?? startup?.time ?? TRACE_WINDOW_SECONDS)
  const elapsedRef = useRef(elapsed)
  elapsedRef.current = elapsed
  const timing = useMemo(() => ({
    read: () => elapsedRef.current,
    restore: (seconds: number) => setElapsed(current => Math.max(current, seconds)),
    follower: createSessionClock(),
  }), [link])
  const [simulationPaused, setSimulationPaused] = useState(startup?.paused ?? (localTransition?.paused === true || following))
  const [simulationSpeed, setSimulationSpeed] = useState<EdumonSimulationSpeed>(() => {
    const speed = startup?.speed ?? localTransition?.speed
    return speed === 0.5 || speed === 1.5 || speed === 2 || speed === 4 ? speed : 1
  })
  const [resetRevision, setResetRevision] = useState<string | null>(null)
  const observedResetRevisionRef = useRef<string | null>(null)
  simulationPausedRef.current = simulationPaused
  simulationSpeedRef.current = simulationSpeed
  const [frozen, setFrozen] = useState(false)
  const [frozenSamples, setFrozenSamples] = useState<MonitorSample[] | null>(null)
  const [laserActive, setLaserActive] = useState(false)
  const [auxiliaryMonitor, setAuxiliaryMonitor] = useState<EdumonAuxiliaryMonitorId | null>(null)
  const [topPanel, setTopPanel] = useState<'scenario' | 'about' | null>(null)
  const [selectedSavedScenarioId, setSelectedSavedScenarioId] = useState('')
  const launchedScenarioRef = useRef<string | null>(null)
  const [pendingStudioSessionMode, setPendingStudioSessionMode] = useState<ProductSessionRuntimeMode | null>(null)
  const [scenarioQuestionState, setScenarioQuestionState] = useState({ answered: false, correct: false })
  const [scenarioMediaState, setScenarioMediaState] = useState({ ended: false, acknowledged: false })
  const [scenarioActionEvent, setScenarioActionEvent] = useState<{ actionId: string; sequence: number; simulationTime: number } | null>(null)
  const sessionAlarms = useSessionAlarms(productId, link ? 'room' : v2PreviewEnabled ? 'preview'
    : new URLSearchParams(location.search).has('assignment') ? 'assignment' : 'local')
  const { limits: alarmLimits, setLimits: setAlarmLimits } = sessionAlarms
  const [alarmLimitsOpen, setAlarmLimitsOpen] = useState(false)
  const screenWakeLock = useScreenWakeLock()

  useEffect(() => {
    const syncActionEvent = () => {
      const latest = [...getActionRuntimeLog()].reverse().find((entry) => entry.type === 'activate' && Boolean(entry.actionId))
      setScenarioActionEvent(latest?.actionId ? { actionId: latest.actionId, sequence: latest.sequence, simulationTime: latest.simulationTime } : null)
    }
    syncActionEvent()
    return subscribeToActionRuntime(syncActionEvent)
  }, [])

  // v2 already publishes canonical simulated time in each authoritative
  // snapshot. Do not maintain a second 250-ms React state clock in the parent:
  // it rerenders the entire monitor repeatedly and can stall the RAF renderer.
  // The +TRACE_WINDOW_SECONDS offset preserves the existing scenario/UI time
  // origin; the waveform renderer keeps its own continuously advancing clock.
  useEffect(() => {
    if (!v2PreviewEnabled || v2RespiratoryState.simulationTime == null) return
    const canonicalElapsed = TRACE_WINDOW_SECONDS + v2RespiratoryState.simulationTime
    setElapsed(current => current === canonicalElapsed ? current : canonicalElapsed)
  }, [v2PreviewEnabled, v2RespiratoryState.simulationTime])

  const linkedScenario = link ? retainScenarioTracks(linkedScenarioRef.current, previousTarget.current, patientState) : null
  const linkedRamp = link && !linkedScenario?.tracks.length ? linkedPatientRamp(previousTarget.current, patientTransitionRef.current,
    patientState, patientTransitionSeconds, elapsed) : null
  const scenarioResult = linkedScenario && interpolateScenarioRamp(linkedScenario, patientState, elapsed)
  const scenarioRamp = scenarioResult?.running ? linkedScenario : null
  useLayoutEffect(() => {
    if (!link) return
    previousTarget.current = patientState
    patientTransitionRef.current = linkedRamp
    linkedScenarioRef.current = scenarioRamp
  }, [link, patientState, linkedRamp, scenarioRamp])

  const effectivePatientState = (() => {
    if (scenarioResult) {
      effectivePatientRef.current = scenarioResult.patient
      return scenarioResult.patient
    }
    const scenarioTransition = scenarioTransitionRef.current
    if (scenarioTransition) {
      const result = interpolateEdumonScenarioPatientTransition(scenarioTransition, elapsed)
      effectivePatientRef.current = result.patient
      if (!result.running) scenarioTransitionRef.current = null
      return result.patient
    }
    const transition = link ? linkedRamp : patientTransitionRef.current
    if (!transition) { effectivePatientRef.current = { ...patientState }; return patientState }
    const progress = (elapsed - transition.start) / Math.max(transition.duration, 0.001)
    const ramp = interpolateMonitorPatientState(transition.from, transition.to, progress)
    // The ramp contains six vital signs only. Keep linked device settings and
    // anaesthetic state available while HR and the other vitals are changing.
    const physiology = transition.to.anaestheticPhysiology
    const next = link ? { ...transition.to, ...ramp }
      : physiology && physiology.depthOfAnaesthesia !== 5 ? { ...ramp, anaestheticPhysiology: physiology } : ramp
    effectivePatientRef.current = next
    if (progress >= 1) { effectivePatientRef.current = { ...transition.to }; patientTransitionRef.current = null; return transition.to }
    return next
  })()
  const liveSamples = useMemo(() => {
    const measuring = v2PreviewEnabled && waveformDiagnosticsEnabled()
    const started = measuring ? performance.now() : 0
    // The v2 waveform renderer is the sole caller of the shared waveform
    // generator in v2. Calling it here would race its independent clock and
    // rewind/reset the rolling signal history.
    const result = v2PreviewEnabled ? [] : generateMonitorSamples(effectivePatientState, elapsed, TRACE_WINDOW_SECONDS, SAMPLE_RATE)
    if (measuring) {
      const elapsedMs = performance.now() - started
      if (elapsedMs > 8) recordWaveformDiagnostic('slow-waveform-generation', {
        durationMs: Math.round(elapsedMs * 10) / 10, samples: result.length,
        simulatedTime: Math.round(elapsed * 10) / 10,
      })
    }
    return result
  }, [effectivePatientState, elapsed, v2PreviewEnabled])
  const samples = frozenSamples ?? liveSamples
  const browserMeasurements = measurementsFor(effectivePatientState)
  // The v1 HR number averages five historic beats; that lags behind a falling
  // HR and can show ~60 while the authoritative v2 low-HR alarm fires at <50.
  // In v2, expose the same canonical projected value used by its alarm model.
  // Preserve v1 five-beat averaging and all other monitor measurements.
  const measurements = v2PreviewEnabled && v2MonitorState.measuredHeartRate != null
    ? { ...browserMeasurements, heartRate: Math.round(v2MonitorState.measuredHeartRate) }
    : browserMeasurements
  const connection = useAnaesthConnection(link, {
    patient: patientState, paused: simulationPaused, speed: simulationSpeed, transition: patientTransitionSeconds,
    scenarioRamp: !following ? scenarioRamp ?? undefined : undefined,
    // Manual ramps retain the original six inputs. Neither kind streams measurements.
    ramp: !following && linkedRamp ? captureRamp({
      ...linkedRamp, from: vitalInputs(linkedRamp.from),
    }) : undefined,
  }, (next, initial) => {
    // Reuse the normal local patient and clock controls, never the waveform history.
    setPatientState(previous => JSON.stringify(previous) === JSON.stringify(next.patient) ? previous : next.patient)
    setPatientTransitionSeconds(next.transition)
    setSimulationPaused(next.paused)
    setSimulationSpeed(next.speed)
    if (initial || next.ramp || next.scenarioRamp || linkedScenarioRef.current) {
      // The clock is accepted before settings. Use its simulation time even
      // when the React elapsed update has not yet committed on this page.
      const time = following ? (timing.follower.lessonTime() ?? elapsedRef.current * 1000) / 1000 : elapsedRef.current
      const restored = prepareTransition(next.ramp, next.patient, time, validVitals, interpolateMonitorPatientState)
      // An accepted candidate edit is applied on the instructor before the
      // next publish. It is not a new stage or a recovered room snapshot.
      const plan = !initial && !following
        ? retainScenarioTracks(next.scenarioRamp, previousTarget.current, next.patient)
        : next.scenarioRamp
      const scripted = plan && interpolateScenarioRamp(plan, next.patient, time)
      linkedScenarioRef.current = scripted?.running ? plan ?? null : null
      // Only a new page has provisional beats. A live reconnect retains the
      // measured history, including beats acquired before the interruption.
      if (!acceptedRoomPatient.current && (restored.ramp || scripted?.running)) resetMonitorWaveformHistory()
      acceptedRoomPatient.current = true
      previousTarget.current = next.patient
      patientTransitionRef.current = restored.ramp
      effectivePatientRef.current = scripted?.patient ?? restored.effective
    }
  }, () => setSimulationPaused(true), FALLBACK_ANA_ACTIONS, timing.restore,
    index => deriveNibpReading(effectivePatientState, index),
    edumonAlarmLimits.valid(alarmLimits) ? alarmLimits : DEFAULT_EDUMON_ALARM_LIMITS, setAlarmLimits, timing, pin => sessionAlarms.enter('room', pin))
  useEffect(() => {
    if (connection?.ended) sessionAlarms.leave()
  }, [connection?.ended, sessionAlarms.leave])
  const teachingHost = module.id === 'ana' ? edumonAnaTeachingHost : edumonIcuTeachingHost
  const [displayDefaults, setDisplayDefaults] = useState<DisplayPin<'anaesth' | 'icu'>>()
  const displayRoom = useRef<string | undefined>(undefined)
  const sharedTeachingState = useMemo<EdumonTeachingState>(() => ({ displayDefaults, alarmDefaults: sessionAlarms.pin, patient: patientState, patientTransitionSeconds, simulationPaused, simulationSpeed, alarmLimits: legacyAlarmLimits.restore(alarmLimits), resetRevision, lastActionId: scenarioActionEvent?.actionId ?? null, actionSequence: scenarioActionEvent?.sequence ?? 0, actionSimulationTime: scenarioActionEvent?.simulationTime ?? null }), [patientState, patientTransitionSeconds, simulationPaused, simulationSpeed, alarmLimits, resetRevision, scenarioActionEvent, sessionAlarms.pin, displayDefaults])
  const teachingSession = useProductTeachingSession<EdumonTeachingState>({
    productId: teachingHost.appId,
    discoverRecovery: !v2PreviewEnabled && !link,
    localSimulationRun: link ? alarmLogRun(link) : undefined,
    localSimulationActor: link?.role,
    localSimulationTime: link ? getActionRuntimeSimulationTime : undefined,
    logCompletedAlarmAdjustments: productId === 'anaesth' && !v2PreviewEnabled,
    state: sharedTeachingState,
    prepareSessionState: async state => {
      const { alarmDefaults, displayDefaults } = await organisationDefaults(productId)
      return { ...state, displayDefaults, alarmDefaults, alarmLimits: legacyAlarmLimits.restore(alarmDefaults.limits) }
    },
    onSessionAlarms: (id, role, state) => {
      if (displayRoom.current !== id) {
        displayRoom.current = id
        setDisplayDefaults(state.displayDefaults)
      }
      sessionAlarms.enter('teaching:' + id + ':' + role, state.alarmDefaults)
    },
    onSessionAlarmsCleared: () => { displayRoom.current = undefined; setDisplayDefaults(undefined); sessionAlarms.leave() },
    mergeCandidateState: (localState, instructorState) => ({
      ...instructorState,
      alarmLimits: localState.alarmLimits,
      lastActionId: localState.lastActionId ?? null,
      actionSequence: localState.actionSequence ?? 0,
      actionSimulationTime: localState.actionSimulationTime ?? null,
      resetRevision: instructorState.resetRevision ?? null,
      patient: {
        ...instructorState.patient,
        respiratory: localState.patient.respiratory ?? instructorState.patient.respiratory,
        anaestheticGases: localState.patient.anaestheticGases ?? instructorState.patient.anaestheticGases,
      },
    }),
    setState: (next, managedClock) => {
      if (v2PreviewEnabled) return
      // A candidate's EtSevo/BIS time-series is local derived state and must be
      // explicitly cleared when the instructor resets the shared Simulation.
      if (next.resetRevision && next.resetRevision !== observedResetRevisionRef.current) {
        observedResetRevisionRef.current = next.resetRevision
        clearActionRuntime()
        clearActionRuntimeLog()
        window.dispatchEvent(new Event(LOPPJUSIM_SIMULATION_RESET_EVENT))
      }
      setPatientState(next.patient)
      setPatientTransitionSeconds(next.patientTransitionSeconds ?? 0)
      // The product snapshot may arrive after a newer clock publication.
      if (!managedClock || productId !== 'anaesth') {
        setSimulationPaused(next.simulationPaused)
        setSimulationSpeed(next.simulationSpeed)
      }
      if (next.runtimeMode === 'simulation' && !link)
        setAlarmLimits(current => ({ ...current, ...legacyAlarmLimits.restore(next.alarmLimits) }))
    },
  })
  // In V3 the clock drives measurements and drug effects even while the
  // local canvases show a held frame. Unlinked monitors retain their old freeze.
  const liveTeaching = !link && !v2PreviewEnabled && productId === 'anaesth' && teachingSession.role !== 'standalone'
  const teachingClock = useTeachingClock({
    session: liveTeaching ? teachingSession.session : null,
    role: liveTeaching ? teachingSession.role : 'standalone', mode: teachingSession.runtimeMode,
    elapsedMs: elapsed * 1000, originMs: 0, paused: simulationPaused, speed: simulationSpeed, resetToken: resetRevision,
    connected: teachingSession.connection === 'connected', members: teachingSession.members.length,
    controls: { pause: setSimulationPaused, speed: setSimulationSpeed, restore: ms => timing.restore(ms / 1000) },
  })
  const isTeachingFollower = liveTeaching && teachingSession.role === 'candidate'
  const follower = following ? timing.follower : isTeachingFollower ? teachingClock.follower : undefined
  const clockMode = following ? 'simulation' : teachingSession.runtimeMode
  const lessonMs = isTeachingFollower && clockMode === 'teaching' ? teachingClock.follower.lessonTime() : undefined
  const freezeClock = !link && frozen
  useEffect(() => {
    if (freezeClock || simulationPaused || v2PreviewEnabled) return
    let frame = 0
    let last = performance.now()
    const tick = (now: number) => {
      const deltaSeconds = Math.min(0.1, Math.max(0, (now - last) / 1000))
      const gapMs = now - last
      last = now
      if (v2PreviewEnabled && waveformDiagnosticsEnabled() && gapMs > 40)
        recordWaveformDiagnostic('raf-frame-gap', {
          gapMs: Math.round(gapMs * 10) / 10, visibility: document.visibilityState,
          simulationSpeed,
        })
      const delta = follower
        ? follower.advance(clockMode, elapsedRef.current * 1000, deltaSeconds * 1000,
          simulationPaused, simulationSpeed, 250) / 1000
        : deltaSeconds * simulationSpeed
      if (delta > 0) setElapsed(current => current + delta)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [freezeClock, simulationPaused, simulationSpeed, v2PreviewEnabled, follower, clockMode])

  // A pause may arrive after an interruption. Only drain the missed interval
  // up to that confirmed pause, without restarting the regular animation loop.
  useEffect(() => {
    if (!simulationPaused || !follower || freezeClock || v2PreviewEnabled || clockMode !== 'simulation') return
    const delta = follower.advance(clockMode, elapsed * 1000, 0, true, simulationSpeed, 250)
    if (delta <= 0) return
    const frame = requestAnimationFrame(() => setElapsed(current => current + delta / 1000))
    return () => cancelAnimationFrame(frame)
  }, [simulationPaused, follower, follower?.anchor, elapsed, freezeClock, v2PreviewEnabled, clockMode, simulationSpeed])

  const teachingPrompts = useTeachingPrompts(teachingSession.role, teachingSession.session?.id ?? null, teachingHost)
  const liveTeachingMedia = useTeachingMediaPresentation(teachingSession.role, teachingSession.session?.id ?? null)
  useEffect(() => {
    const onReset = () => {
      setLocalRecoveryTime(undefined)
      patientTransitionRef.current = null
      scenarioTransitionRef.current = null
      linkedScenarioRef.current = null
      previousTarget.current = patientState
      // Only the instructor publishes a reset. Standalone resets stay local;
      // candidates follow the canonical resetRevision instead of rebroadcasting.
      if (teachingSession.role !== 'instructor' || teachingSession.runtimeMode !== 'simulation') return
      const revision = crypto.randomUUID()
      observedResetRevisionRef.current = revision
      setResetRevision(revision)
    }
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, onReset)
    return () => window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, onReset)
  }, [teachingSession.role, teachingSession.runtimeMode, link, patientState])

  useEffect(() => {
    if (v2PreviewEnabled) return
    const onOpenSessions = () => setTopPanel('scenario')
    window.addEventListener(LOPPJUSIM_OPEN_SESSIONS_EVENT, onOpenSessions)
    return () => window.removeEventListener(LOPPJUSIM_OPEN_SESSIONS_EVENT, onOpenSessions)
  }, [])

  const candidateCount = teachingSession.members.filter((member) => member.role === 'candidate').length
  const candidateLocked = teachingSession.role === 'candidate'
  const accountChangeLocked = teachingSession.role !== 'standalone'
  const accountAuth = useInstructorAccountAuth({ locked: accountChangeLocked })
  const instructorAuthenticated = Boolean(accountAuth.account)
  const scenarioProduct = productId
  const product = getSimulationProduct(scenarioProduct)
  const scenarioLibrary = useProductScenarioLibrary<EdumonStoredScenario>(scenarioProduct, instructorAuthenticated && !following)
  const savedScenarios = scenarioLibrary.items
  const savedScenariosBusy = scenarioLibrary.busy
  const savedScenarioMessage = scenarioLibrary.message ?? (!savedScenariosBusy && instructorAuthenticated && !savedScenarios.length ? 'No saved scenarios for this simulator yet. Create one in Scenario Builder.' : null)
  useEffect(() => { setSelectedSavedScenarioId((current) => savedScenarios.some((row) => row.id === current) ? current : (savedScenarios[0]?.id ?? '')) }, [savedScenarios])

  const displayControls = useSimulationDisplayControls<MonitorSample[]>({
    role: teachingSession.role,
    sessionId: teachingSession.session?.id ?? null,
    frozen,
    setFrozen,
    frozenSnapshot: frozenSamples,
    setFrozenSnapshot: setFrozenSamples,
    captureSnapshot: () => liveSamples,
    laserEnabled: laserActive,
    setLaserEnabled: setLaserActive,
  })

  const recoveredStage = useRef<string | null>(null)
  const recoveredStageTime = useRef<number | undefined>(undefined)
  const edumonScenarioAdapter = useMemo(() => createEdumonScenarioRuntimeAdapter((snapshot, stageContext) => {
    const saved = stageContext.recovery
    recoveredStage.current = saved ? stageContext.scenario.id + ':' + stageContext.stageIndex : null
    recoveredStageTime.current = saved?.simulationTime
    const previous = saved?.state as EdumonScenarioRuntimeContext | undefined
    const origin = previous?.transitionOrigin
    const resume = saved && origin && validMonitorPatient(origin.from) && Number.isFinite(origin.start) &&
      origin.start >= 0 && Number.isFinite(saved.simulationTime) && saved.simulationTime >= origin.start
    const stage = resume ? stageContext.scenario.stages[stageContext.stageIndex] : stageContext.stage
    if (v2PreviewEnabled) return
    const target = buildEdumonScenarioStageTarget(
      module.id === 'icu' ? 'icu' : 'anaesth',
      {
        patient: resume ? origin.from : { ...effectivePatientRef.current },
        simulationPaused: simulationPausedRef.current,
        simulationSpeed: simulationSpeedRef.current,
      },
      resume ? stage.snapshot : snapshot,
      stage.appliedVariableIds,
      !link && (!saved || !previous?.standalone),
      Boolean(stageContext.checkpoint),
    )
    // Keep the saved target; only the authored stage supplies variable paths
    // and policies. Never trust arbitrary paths from browser storage.
    const restored = resume && validMonitorPatient(snapshot.patient) ? snapshot.patient : target.patient
    // Scenario storage is keyed by path/invitation, not by verified learner.
    // Until the scoped checkpoint is accepted, only the authored depth can
    // be used. Do not import another learner's live response baseline.
    const isolateDepth = saved && (new URLSearchParams(location.search).has('assignment') || teachingSession.session)
    const scopedPatient = (patient: MonitorPatientState) => isolateDepth
      ? { ...patient, anaestheticPhysiology: stageContext.scenario.stages[stageContext.stageIndex].snapshot.patient.anaestheticPhysiology }
      : patient
    const targetPatient = scopedPatient(restored)
    const manual = saved && !resume && validMonitorPatient(snapshot.patient)
      ? recoverRamp(previous?.manualRamp, scopedPatient(snapshot.patient), saved.simulationTime, validMonitorPatient) : null
    if (saved && previous?.standalone && previous.events && !restoreScenarioEvents(previous.events, saved.simulationTime,
      module.id === 'icu' ? 'edumon-icu' : 'edumon-ana', module.id === 'ana' ? FALLBACK_ANA_ACTIONS : [])) {
      throw new Error('Invalid scenario event checkpoint.')
    }
    if (saved && previous?.standalone && previous.visibility) {
      restoreMonitorVisibility(previous.visibility, monitorDefinitions(module.id))
    }
    if (saved && previous?.standalone && previous.drugs) {
      if (!restoreLocalDrugs(previous.drugs, saved.simulationTime)) throw new Error('Invalid scenario drug checkpoint.')
    }
    if (saved && (resume || manual || previous?.standalone)) timing.restore(saved.simulationTime)
    scenarioPatientBaselineRef.current = { ...targetPatient }
    const transition = stage.transition ?? { mode: 'immediate' as const }
    const overrides = stage.transitionOverrides ?? {}
    const hasLinear = target.transitionPatientVariables.some((variable) => {
      const policy = overrides[variable.policyId ?? variable.id] ?? transition
      return policy.mode === 'linear' && policy.durationSeconds > 0
    })
    if (link) {
      if (following || !stageContext.checkpoint || saved) throw new Error('Only the instructor can apply a simulation stage.')
      const ramp = resolveScenarioRamp({
        from: effectivePatientRef.current, to: targetPatient,
        start: stageContext.stageStartedSimulationTime, defaultPolicy: transition, overrides,
        variables: target.transitionPatientVariables,
      })
      const scenarioRamp = ramp.tracks.length ? ramp : undefined
      if (!validSnapshot({ patient: targetPatient, paused: target.simulationPaused, speed: target.simulationSpeed,
        transition: patientTransitionSeconds, scenarioRamp })) throw new Error('Invalid linked scenario patient settings.')
      // Stage entry replaces the previous plan, not the instructor's manual preset.
      patientTransitionRef.current = null
      previousTarget.current = targetPatient
      linkedScenarioRef.current = scenarioRamp ?? null
      setPatientState(targetPatient)
      setSimulationPaused(target.simulationPaused)
      setSimulationSpeed(target.simulationSpeed)
      stageContext.checkpoint({})
      return
    }
    patientTransitionRef.current = manual
    if (manual) {
      scenarioTransitionRef.current = null
      restoringManual.current = true
      setPatientTransitionSeconds(manual.duration)
    } else if (hasLinear) {
      scenarioTransitionRef.current = {
        from: resume ? origin.from : { ...effectivePatientRef.current },
        to: targetPatient,
        start: resume ? origin.start : stageContext.stageStartedSimulationTime,
        defaultPolicy: transition,
        overrides,
        variables: target.transitionPatientVariables,
      }
    } else {
      scenarioTransitionRef.current = null
      effectivePatientRef.current = { ...targetPatient }
    }
    setPatientState(manual?.to ?? targetPatient)
    const paused = resume || previous?.standalone ? snapshot.simulationPaused : target.simulationPaused
    const speed = resume || previous?.standalone ? snapshot.simulationSpeed : target.simulationSpeed
    if (!following) setSimulationPaused(paused)
    setSimulationSpeed(speed)
    if (stageContext.checkpoint) {
      const active = scenarioTransitionRef.current
      stageContext.checkpoint({
        standalone: true, state: { ...target, patient: targetPatient, simulationPaused: paused, simulationSpeed: speed },
        transitionOrigin: active ? { from: active.from, start: active.start } : undefined,
        drugs: captureLocalDrugs(), events: captureScenarioEvents(), visibility: readMonitorVisibility(),
      })
    }
  }), [module.id, following, timing, teachingSession.session?.id])
  const standalone = !v2PreviewEnabled && !link && teachingSession.role === 'standalone' && !teachingSession.session &&
    !new URLSearchParams(location.search).has('assignment')
  const studioAdapter = useMemo(() => createEdumonAuthoringAdapter(productId, productId), [productId])
  const linked = Boolean(link && !v2PreviewEnabled && productId === 'anaesth')
  const simulation = linked && link?.role === 'instructor' && connection ? bindSimulation(link.room, connection) : undefined
  const scenarioBinding: StandaloneBinding<EdumonScenarioSnapshot, EdumonScenarioTrigger> = {
    product: productId, instructorId: accountAuth.account?.id ?? null, checking: accountAuth.checking,
    resolveLaunch: definition => {
      const row = savedScenarios.find(item => item.scenario.definition.id === definition.id &&
        item.updated_at === definition.revision && item.instructor_id === accountAuth.account?.id)
      return row ? { ...row.scenario.definition, revision: row.updated_at, supportedModes: row.scenario.supportedModes } : undefined
    },
    prepare: definition => {
      const document = executionDocument(studioAdapter, definition.name, {
        schemaVersion: 3, kind: 'dynamic', description: definition.description ?? '', definition, supportedModes: definition.supportedModes,
      })
      const environment = productId === 'anaesth' ? 'edumon-ana' : 'edumon-icu'
      const triggers = [...document.stages.flatMap(stage => stage.triggers),
        ...document.branches.flatMap(branch => branch.triggers ?? [branch.trigger])]
      const actions = triggers.flatMap(trigger => {
        if (trigger.type !== 'clinical-action') return []
        const id = trigger.actionId
        if (linked) return connection?.simulation.actions?.definitions.some(a => a.id === id) &&
          !ANAESTH_SCENARIO_MONITORING_CONTROLS.some(c => c.actionId === id) ? [id] : []
        return getCachedEdusimActionDefinition(id, environment) ||
          (productId === 'anaesth' && FALLBACK_ANA_ACTIONS.some(a => a.id === id)) ? [id] : []
      })
      const capabilities = scenarioCapabilities(studioAdapter, actions, [])
      if (productId === 'anaesth') capabilities.monitoring = ANAESTH_SCENARIO_MONITORING_CONTROLS.map(control => control.id)
      return { document, capabilities }
    },
  }
  const scenarioRuntime = useTeachingScenarioRuntime(edumonScenarioAdapter, !v2PreviewEnabled && !link, standalone ? scenarioBinding
    : linked && !following ? { ...scenarioBinding, simulation } : undefined, Boolean(link))
  const { record } = scenarioRuntime
  const state = connection?.scenario
  const candidateView = following && linked && !(connection?.ended && state?.view?.media) ? state?.view : undefined
  const mediaContent = scenarioRuntime.stage?.content
  const candidateMedia = useSimulationMedia(link, connection, record, mediaContent?.kind === 'media' ? mediaContent.media : undefined)
  const [panelKey, setPanelKey] = useState(0)
  useEffect(() => {
    if (!connection || !simulation?.ready || !record || !scenarioRuntime.scenario ||
        record.scope.learnerId !== simulation.learnerId || record.scope.generation !== simulation.generation ||
        record.revision !== simulation.revision + 1) return
    connection.simulationScenario.publish(projectSimulation(scenarioRuntime.scenario, record, state))
  }, [connection, simulation, record, scenarioRuntime.scenario, state])
  const stopLinkedScenario = () => {
    if (simulation?.ready && state?.view) {
      const { scope, generation, runId, visit, revision } = state
      if (connection?.simulationScenario.publish({ scope, generation, runId, visit, revision: revision + 1, view: null }))
        scenarioRuntime.stop()
    }
  }
  const extendedLimits = productId === 'anaesth' && !v2PreviewEnabled && !teachingSession.session
  const { systolicPressure, diastolicPressure, meanPressure } = measurements
  const edumonAlarmEvaluations = useMemo(() => evaluateEdumonAlarms(effectivePatientState, meanPressure, alarmLimits,
    extendedLimits ? { systolicPressure, diastolicPressure } : undefined),
    [effectivePatientState, meanPressure, systolicPressure, diastolicPressure, alarmLimits, extendedLimits])
  const alarmController = useSharedAlarmController({
    role: teachingSession.role,
    sessionId: teachingSession.session?.id ?? null,
    policy: { syncAlarms: Boolean(teachingSession.session) && teachingSession.runtimeMode === 'simulation', candidateCanEditAlarms: false, alarmsSilent: false },
    evaluations: applyBannerPriorities(v2PreviewEnabled ? v2AlarmState?.evaluations ?? [] : edumonAlarmEvaluations,
      sessionAlarms.pin),
    paused: simulationPaused || Boolean(v2PreviewEnabled && v2AlarmState?.silenced),
    // Shorter resolved-alarm history in the educational v2 pilot only.
    // Keep the existing 10-second yellow transition and v1 defaults.
    retainedMs: v2PreviewEnabled ? 30_000 : 120_000,
  })

  useEffect(() => {
    if (!v2PreviewEnabled || !v2AlarmState?.display) {
      setV2MonitorDisplayAuthority(null)
      return
    }
    setV2MonitorDisplayAuthority(v2AlarmState.display,
      v2AlarmState.role === 'instructor'
        ? (parameter, enabled) => v2AlarmRequestRef.current?.('alarm.display.set', { parameter, enabled })
        : undefined)
  }, [v2PreviewEnabled, v2AlarmState?.display, v2AlarmState?.role])
  useEffect(() => () => setV2MonitorDisplayAuthority(null), [])

  useEffect(() => {
    if (!v2PreviewEnabled || !v2AlarmState?.limits) return
    const next = v2AlarmState.limits
    setAlarmLimits(current => {
      const updated = { ...current, heartRateLow: next.heartRateLow,
        heartRateHigh: next.heartRateHigh, mapLow: next.mapLow, mapHigh: next.mapHigh,
        spo2Low: next.spo2Low, spo2High: next.spo2High }
      return Object.keys(updated).every(key => current[key as keyof EdumonAlarmLimits] === updated[key as keyof EdumonAlarmLimits])
        ? current : updated
    })
  }, [v2PreviewEnabled, v2AlarmState?.limits])

  const params = new URLSearchParams(location.search)
  const { owner, manual: localScope } = localRunScope(productId, teachingSession, params,
    scenarioRuntime.status !== 'idle', Boolean(link) || v2PreviewEnabled)
  const stageKey = scenarioRuntime.scenario && scenarioRuntime.status !== 'idle'
    ? scenarioRuntime.scenario.id + ':' + scenarioRuntime.stageIndex : null
  const visitKey = scenarioRuntime.standalone ? stageKey + ':' + scenarioRuntime.standalone.runId + ':' + scenarioRuntime.standalone.visit : stageKey
  // A local scenario must have passed the existing recovery/expiry checks
  // before its tab-local drugs are eligible. Never import into a new stage.
  const drugScope = owner && stageKey
    ? owner + ':scenario:' + visitKey + ':assignment:' + (params.get('assignment') ?? '')
    : localScope
  useLocalCheckpoint(drugScope && 'loppjusim.local-drugs:' + drugScope, () => {
    const drugs = captureLocalDrugs()
    if (!drugs) return null
    return { drugs, time: elapsedRef.current, paused: simulationPausedRef.current, speed: simulationSpeedRef.current }
  }, saved => {
    if (stageKey && recoveredStage.current !== stageKey) return
    if (typeof saved.paused !== 'boolean' || ![0.5, 1, 1.5, 2, 4].includes(saved.speed) ||
        !Number.isFinite(saved.time) || saved.time < TRACE_WINDOW_SECONDS || !restoreLocalDrugs(saved.drugs, saved.time)) return
    // Do not turn a historical administration into a new scenario trigger.
    const last = getActionRuntimeLog().at(-1)
    if (last) scenarioActionBaselineRef.current.local = last.sequence
    if (teachingSession.role === 'standalone') {
      setLocalRecoveryTime(saved.time)
      timing.restore(saved.time)
      setSimulationPaused(saved.paused)
      setSimulationSpeed(saved.speed)
    }
  })
  useLocalTransition(localScope, () => ({ ramp: patientTransitionRef.current, time: elapsedRef.current,
    paused: simulationPausedRef.current, speed: simulationSpeedRef.current }),
    validMonitorPatient, saved => {
      restoringManual.current = true
      timing.restore(saved.time)
      patientTransitionRef.current = recoverRamp(saved.ramp, saved.target, saved.time, validMonitorPatient)
      setPatientState(saved.target)
      setPatientTransitionSeconds(saved.ramp.duration)
    })
  useEffect(() => { if (!link) persistence.writeNumber('patient-transition-seconds', patientTransitionSeconds) }, [patientTransitionSeconds, persistence, link])
  useEffect(() => {
    if (link) return
    if (v2PreviewEnabled) {
      // V2 owns the measured HR transition; never duplicate it in the browser.
      patientTransitionRef.current = null
      effectivePatientRef.current = { ...patientState }
      return
    }
    if (scenarioTransitionRef.current) return
    if (restoringManual.current) {
      if (patientTransitionRef.current?.to === patientState) restoringManual.current = false
      return
    }
    if (patientTransitionSeconds <= 0) { effectivePatientRef.current = { ...patientState }; patientTransitionRef.current = null; return }
    patientTransitionRef.current = { from: { ...effectivePatientRef.current }, to: { ...patientState }, start: elapsed, duration: patientTransitionSeconds }
  }, [patientState, patientTransitionSeconds, v2PreviewEnabled, link])

  useEffect(() => {
    if (alarmController.candidateLocked) setAlarmLimitsOpen(false)
  }, [alarmController.candidateLocked])

  const loadSavedScenario = async (id: string, local = true) => {
    const row = savedScenarios.find((item) => item.id === id)
    if (!row || row.instructor_id !== accountAuth.account?.id) return false
    return scenarioRuntime.start({ ...row.scenario.definition, revision: row.updated_at, supportedModes: row.scenario.supportedModes }, elapsed, local)
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (v2PreviewEnabled) return
    const requested = params.get('scenario')
    if (!scenarioRuntime.persistenceReady || !requested || !instructorAuthenticated || teachingSession.role !== 'standalone' || launchedScenarioRef.current === requested) return
    if (!savedScenarios.some((row) => row.id === requested)) return
    const requestedMode = params.get('mode')
    const sessionMode = isLiveInstructorSessionMode(requestedMode) ? requestedMode : null
    launchedScenarioRef.current = requested
    if (sessionMode) teachingSession.setPreferredRuntimeMode(sessionMode)
    const resuming = !sessionMode && scenarioRuntime.standalone && scenarioRuntime.scenario?.id ===
      savedScenarios.find(row => row.id === requested)?.scenario.definition.id
    void (resuming ? Promise.resolve(true) : loadSavedScenario(requested, !sessionMode)).then((loaded) => {
      if (!loaded) return
      if (sessionMode) {
        setPendingStudioSessionMode(sessionMode)
        return
      }
      const url = new URL(window.location.href)
      url.searchParams.delete('scenario')
      url.searchParams.delete('mode')
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
    })
  }, [instructorAuthenticated, teachingSession.role, savedScenarios, scenarioRuntime.persistenceReady])

  useEffect(() => {
    if (!pendingStudioSessionMode || teachingSession.role !== 'standalone' || scenarioRuntime.status !== 'running') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void teachingSession.startInstructor(pendingStudioSessionMode).then((row) => {
        if (cancelled || !row) return
        setPendingStudioSessionMode(null)
        const url = new URL(window.location.href)
        url.searchParams.delete('scenario')
        url.searchParams.delete('mode')
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
      })
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [pendingStudioSessionMode, teachingSession.role, scenarioRuntime.status])

  const selfDirected = useSharedSelfDirectedScenario<EdumonStoredScenario>({
    enabled: !v2PreviewEnabled && !link && scenarioRuntime.persistenceReady,
    product: scenarioProduct,
    stageIndex: scenarioRuntime.stageIndex,
    status: scenarioRuntime.status,
    complete: scenarioRuntime.status === 'complete',
    onStart: async (run) => {
      sessionAlarms.enter(run.alarmScope, run.alarmDefaults)
      if (scenarioRuntime.scenario?.id !== run.scenario.definition.id || scenarioRuntime.status === 'idle') {
        await scenarioRuntime.start(run.scenario.definition, elapsed)
      }
    },
    onClear: () => { sessionAlarms.leave(); scenarioRuntime.stop() },
  })

  // Same run boundaries as local recovery. Do not consume a saved BIS while
  // a case or assignment is still being identified, or on a fresh launch.
  const assignment = params.get('assignment') ?? undefined
  // A Remote launch allocates a new run ID on reload. Use the verified
  // assignment and the current learner, never the invitation alone.
  const learnerSession = selfDirected.run?.assignmentId ?? teachingSession.session?.id
  const [bisLearner, setBisLearner] = useState<{ session: string; user?: string }>()
  useEffect(() => {
    if (!learnerSession) return
    let cancelled = false
    void supabase.auth.getSession().then(({ data }) => {
      const user = data.session?.user?.id
      if (!cancelled) setBisLearner({ session: learnerSession, user })
    }).catch(() => {
      if (!cancelled) setBisLearner({ session: learnerSession })
    })
    return () => { cancelled = true }
  }, [learnerSession])
  const learner = bisLearner?.session === learnerSession ? bisLearner?.user : undefined
  const bisScope = localBisScope(learnerSession && !learner ? null : owner, visitKey, assignment, selfDirected.run?.assignmentId, learner)
  const pendingBis = !link && !v2PreviewEnabled && (!scenarioRuntime.persistenceReady ||
    (assignment && !selfDirected.run && !selfDirected.error) || (learnerSession && bisLearner?.session !== learnerSession))
  // Use the accepted tab/run identity, never an instructor or candidate
  // room cache. A local stage can only recover after the runtime accepts it.
  const depthScope = depthKey(!pendingBis && (stageKey || localScope) ? bisScope : null)
  useLocalCheckpoint<DepthCheckpoint>(depthScope, () => {
    const physiology = resolvedAnaestheticPhysiology(patientState)
    if (physiology.depthOfAnaesthesia === 5 && !stageKey && !learnerSession) return null
    // A paused selection may precede the very first gas frame. In that case
    // use the existing zero-MAC reference, not a new depth command on resume.
    const reference = autoDepth.current ?? depthFromMac(0, physiology.anaestheticSensitivity)
    return { physiology, autoDepth: reference, time: elapsedRef.current,
      paused: simulationPausedRef.current, speed: simulationSpeedRef.current }
  }, saved => {
    if (!validDepth(saved, TRACE_WINDOW_SECONDS) ||
        (stageKey && (recoveredStage.current !== stageKey || saved.time !== recoveredStageTime.current))) return
    if (startup && !stageKey && !learnerSession) return
    autoDepth.current = saved.autoDepth
    // Attach to the accepted target, without replaying or restarting a ramp.
    const scenarioRamp = scenarioTransitionRef.current
    const manualRamp = patientTransitionRef.current
    if (scenarioRamp) {
      const to = withDepth(scenarioRamp.to, saved)
      scenarioTransitionRef.current = { ...scenarioRamp, to }
      setPatientState(to)
    } else if (manualRamp && restoringManual.current) {
      const to = withDepth(manualRamp.to, saved)
      patientTransitionRef.current = { ...manualRamp, to }
      setPatientState(to)
    } else setPatientState(current => withDepth(current, saved))
    if (teachingSession.role === 'standalone' && saved.physiology.depthOfAnaesthesia !== 5) {
      timing.restore(saved.time)
      setSimulationPaused(saved.paused)
      setSimulationSpeed(saved.speed)
    }
  })
  // Keep the live index across stages, but only recover the accepted stage.
  const bisSource: BisSource | undefined = pendingBis ? undefined : {
    time: elapsed,
    scope: link ? JSON.stringify([productId, link.role, link.room, connection?.generation])
      : JSON.stringify([productId, owner, learner, scenarioRuntime.scenario?.id, selfDirected.run?.assignmentId]),
    localKey: bisScope && 'loppjusim.local-bis:' + bisScope,
    recover: !stageKey || recoveredStage.current === stageKey,
  }

  const displayRole = assignment || candidateLocked || (!teachingSession.session && !instructorAuthenticated)
    ? 'candidate' : 'instructor'
  const displayScope = link || v2PreviewEnabled || pendingBis || (learnerSession && !learner) ? null
    : assignment ? selfDirected.run?.alarmScope ?? null
    : teachingSession.session ? JSON.stringify([teachingSession.session.id, learner])
    : accountAuth.checking || params.has('session') ? null
    : JSON.stringify(['standalone', accountAuth.account?.id, params.get('scenario')])
  const stage = scenarioRuntime.scenario?.stages[scenarioRuntime.stageIndex]
  const authoredDisplays = productId === 'anaesth' && stage ? ANAESTH_SCENARIO_MONITORING_CONTROLS
    .filter(c => typeof stage.snapshot.monitoring?.[c.key] === 'boolean' &&
      (!stage.appliedVariableIds || stage.appliedVariableIds.includes(c.id))).map(c => c.actionId) : []
  const displayPin = useSessionDisplay({
    product: productId, role: displayRole, scope: displayScope,
    standalone: !assignment && !teachingSession.session,
    published: assignment ? selfDirected.run?.displayDefaults : displayDefaults,
    read: readMonitorVisibility, valid: validMonitorVisibility,
    restore: saved => restoreMonitorVisibility(saved, monitorDefinitions(module.id), authoredDisplays),
    apply: (profile, reset) => {
      if (reset) queueMicrotask(() => setMonitorProfile(profile))
      else setMonitorProfile(profile, authoredDisplays)
    },
    leave: () => setMonitorProfile(factoryDisplay()[productId].candidate, authoredDisplays),
  })

  // The display shares the accepted run identity, not the numerical BIS
  // payload. Linked roles already use the same reader through candidateMonitor.
  useLocalCheckpoint(!pendingBis && bisScope && !displayPin ? 'loppjusim.local-monitor:' + bisScope : null,
    readMonitorVisibility, saved => {
      if (stageKey && recoveredStage.current !== stageKey) return
      const stage = scenarioRuntime.scenario?.stages[scenarioRuntime.stageIndex]
      const hiddenByStage = productId === 'anaesth' && stage ? ANAESTH_SCENARIO_MONITORING_CONTROLS
        .filter(c => stage.snapshot.monitoring?.[c.key] === false && (!stage.appliedVariableIds || stage.appliedVariableIds.includes(c.id)))
        .map(c => c.actionId) : []
      restoreMonitorVisibility(saved, monitorDefinitions(module.id), scenarioRuntime.standalone ? [] : hiddenByStage)
    })

  const scenarioActionEvents = useMemo(() => {
    const events: Array<{ sourceId: string; actor: 'candidate' | 'instructor'; actionId: string; sequence: number }> = []
    if (scenarioActionEvent) {
      events.push({
        sourceId: 'local',
        actor: selfDirected.active || teachingSession.role === 'candidate' ? 'candidate' : 'instructor',
        actionId: scenarioActionEvent.actionId,
        sequence: scenarioActionEvent.sequence,
      })
    }
    if (teachingSession.role === 'instructor') {
      for (const member of teachingSession.members) {
        if (member.role !== 'candidate') continue
        const state = member.product_state as Partial<EdumonTeachingState> | null
        const actionId = state?.lastActionId
        const sequence = Number(state?.actionSequence ?? 0)
        if (actionId && Number.isFinite(sequence)) events.push({ sourceId: member.id, actor: 'candidate', actionId, sequence })
      }
    }
    return events
  }, [scenarioActionEvent, selfDirected.active, teachingSession.role, teachingSession.members])

  useEffect(() => {
    setScenarioQuestionState({ answered: false, correct: false })
    setScenarioMediaState({ ended: false, acknowledged: false })
    scenarioActionBaselineRef.current = Object.fromEntries(scenarioActionEvents.map((event) => [event.sourceId, event.sequence]))
  }, [scenarioRuntime.scenario?.id, scenarioRuntime.stageIndex, scenarioRuntime.standalone?.visit])

  const selectedAuxiliary = module.auxiliaryMonitors.find((item) => item.id === auxiliaryMonitor) ?? null

  useEffect(() => {
    if (scenarioRuntime.status === 'idle') return
    const active = scenarioTransitionRef.current
    void scenarioRuntime.evaluate({ simulationTime: elapsed,
      transitionOrigin: active ? { from: active.from, start: active.start } : undefined,
      manualRamp: active ? undefined : captureRamp(patientTransitionRef.current),
      state: sharedTeachingState, measurements, standalone: Boolean(scenarioRuntime.standalone),
      drugs: !linked && scenarioRuntime.standalone ? captureLocalDrugs() : undefined,
      events: !linked && scenarioRuntime.standalone ? captureScenarioEvents() : undefined,
      visibility: !linked && scenarioRuntime.standalone ? readMonitorVisibility() : undefined,
      questionAnswered: scenarioQuestionState.answered, questionCorrect: scenarioQuestionState.correct, mediaEnded: scenarioMediaState.ended, mediaAcknowledged: scenarioMediaState.acknowledged, stageBaselinePatient: scenarioPatientBaselineRef.current, actionEvents: scenarioActionEvents, actionBaselines: scenarioActionBaselineRef.current }, elapsed)
  }, [scenarioRuntime, elapsed, sharedTeachingState, measurements, scenarioQuestionState, scenarioMediaState, scenarioActionEvents])

  const lobby = lobbyPath + (following ? '&join=1' : '')
  const sessionPanel = connection ? <section className="simulation-lobby">
    <strong>Simulation · {following ? 'Candidate' : 'Instructor'}</strong>
    <p role="status">{connection.message}</p>
    {linked && state?.view && (!following || (candidateView?.question && !state.answer && !candidateView.answered) ||
      (candidateView?.media && !candidateView.complete)) &&
      <button type="button" onClick={() => { setPanelKey(key => key + 1); setTopPanel(null) }}>
        {following ? candidateView?.media ? 'Show media' : 'Show question' : 'Show scenario'}
      </button>}
    {linked && !following && state?.view && <button type="button" disabled={!simulation?.ready} onClick={stopLinkedScenario}>End scenario</button>}
    <a href={lobby}>Return to simulation lobby</a>
  </section> : (
    <SharedBasicSessionPanel
      role={teachingSession.role}
      session={teachingSession.session}
      members={teachingSession.members}
      connection={teachingSession.connection}
      error={teachingSession.error}
      instructorAuthenticated={instructorAuthenticated}
      recoverableInstructor={teachingSession.recoverableInstructor}
      recoverableCandidate={teachingSession.recoverableCandidate}
      onStartInstructor={teachingSession.startInstructor}
      onResumeInstructor={teachingSession.resumeInstructor}
      onJoinCandidate={teachingSession.joinCandidate}
      onResumeCandidate={teachingSession.resumeCandidate}
      onLeaveSession={teachingSession.leaveSession}
      onEndInstructorSession={teachingSession.endInstructorSession}
      productId={teachingHost.appId}
      productLabel={module.productName}
      productDescription={module.subtitle}
      instructorDashboard={buildProductInstructorDashboard(product, teachingSession.session, {
        simulationPaused,
        onSimulationPausedChange: setSimulationPaused,
        collapseStorageKey: `${product.id}-instructor-dashboard`,
      })}
      renderCandidateTelemetry={(member) => <ProductCandidateTelemetry product={product} member={member} />}
      instructorStart={{
        currentTitle: `${RHYTHM_LABELS[patientState.rhythm]} · HR ${patientState.heartRate} · ${patientState.systolicPressure}/${patientState.diastolicPressure} · SpO₂ ${patientState.spo2}%`,
        currentSummary: 'Configure the patient monitor in standalone mode before opening the room.',
        currentChips: [RHYTHM_LABELS[patientState.rhythm], `HR ${patientState.heartRate}`, `MAP ${measurements.meanPressure ?? "—"}`, `SpO₂ ${patientState.spo2}%`],
        savedOptions: savedScenarios.map((row) => { const snapshot = row.scenario.definition.stages[0]?.snapshot; return { id: row.id, title: row.name, summary: row.scenario.description || 'Saved monitor scenario', chips: snapshot ? [RHYTHM_LABELS[snapshot.patient.rhythm], `HR ${snapshot.patient.heartRate}`, `SpO₂ ${snapshot.patient.spo2}%`] : [] } }),
        selectedSavedId: selectedSavedScenarioId,
        onSelectedSavedIdChange: setSelectedSavedScenarioId,
        savedBusy: savedScenariosBusy,
        savedMessage: savedScenarioMessage,
        onStartCurrent: teachingSession.startInstructor,
        onLoadSaved: loadSavedScenario,
        onStartSaved: async (id) => { if (await loadSavedScenario(id, false)) { await new Promise<void>((resolve) => requestAnimationFrame(() => resolve())); await teachingSession.startInstructor() } },
      }}
    />
  )

  const toggleFreeze = displayControls.toggleFreeze
  const toggleLaser = displayControls.toggleLaser

  // V2 silence is checkpointed in simulated time; the v1 wall-clock silence
  // timer is not its authority. This countdown updates on canonical ticks and
  // stays frozen when the simulation is paused.
  const v2SilenceSeconds = v2AlarmState?.silenced && v2RespiratoryState.simulationTime != null
    ? Math.max(0, Math.ceil((v2AlarmState.silencedUntilSimulationTime - v2RespiratoryState.simulationTime)))
    : 0
  const v2SilenceLabel = v2SilenceSeconds > 0
    ? `${Math.floor(v2SilenceSeconds / 60)}:${String(v2SilenceSeconds % 60).padStart(2, '0')}`
    : undefined

  const silenceAlarm = (durationMs: number) => {
    if (v2PreviewEnabled) {
      if (v2AlarmState?.role !== 'instructor') return
      v2AlarmRequestRef.current?.('alarm.silence.set', { durationSeconds: Math.min(300, Math.max(0, Math.round(durationMs / 1000))) })
    } else alarmController.silenceFor(durationMs)
  }

  const copyEdumonMonitorDiagnostics = async () => {
    await copySimulationDiagnostic<MonitorSample>({
      productId,
      productLabel: module.productName,
      appVersion: EDUMON_APP_VERSION,
      kind: 'monitor-state',
      payload: { simulationTime: elapsed, patient: patientState, measurements, simulationPaused, simulationSpeed },
      waveform: {
        source: frozenSamples ? 'frozen' : 'live',
        sampleIntervalSeconds: 1 / SAMPLE_RATE,
        samples,
        columns: ['time', 'ecg', 'arterialPressure', 'pleth'],
        units: { time: 's', ecg: 'mV', arterialPressure: 'mmHg', pleth: 'relative' },
        sampleTimeSeconds: (sample) => sample.time,
        serializeSample: (sample) => [sample.time, sample.ecg, sample.arterialPressure, sample.pleth],
      },
    })
  }
  const copyEdumonSessionDiagnostics = async () => {
    await copySimulationDiagnostic({
      productId,
      productLabel: module.productName,
      appVersion: EDUMON_APP_VERSION,
      kind: 'session-scenario-state',
      payload: { role: teachingSession.role, session: teachingSession.session, members: teachingSession.members, scenarioRuntime: scenarioRuntime.runtimeSnapshot },
    })
  }
  const pausedLearner = following || teachingSession.role === 'candidate' || selfDirected.active
  const pause = usePauseGate(!v2PreviewEnabled && simulationPaused, pausedLearner,
    JSON.stringify([productId, link?.room, connection?.simulation.generation, teachingSession.session?.id,
      accountAuth.account?.id, selfDirected.run?.runId, record?.scope.runId, resetRevision]),
    !link || Boolean(connection?.simulation.ready && !connection.ended), selfDirected.active && !following)
  const edumonDiagnosticActions: SimulationDiagnosticAction[] = [
    { id: 'monitor', label: 'Monitor State', description: 'Patient settings, measurements and timing', onSelect: copyEdumonMonitorDiagnostics },
    { id: 'session', label: 'Session / Scenario State', description: 'Teaching session and scenario runtime state', onSelect: copyEdumonSessionDiagnostics },
  ]

  return (
    <Profiler id="anaesth-v2-root" onRender={onV2Profile}>
    <PauseContext.Provider value={pause.gate}>
    <main {...pause.handlers} className={`app-shell edumon-app-shell edumon-module-${module.id}`}
      data-active-alarm-keys={alarmController.activeKeys.join(' ')}>
      {v2PreviewEnabled && (
        <Profiler id="anaesth-v2-preview" onRender={onV2Profile}>
        <AnaesthSessionV2Preview
          heartRateTransitionSeconds={patientTransitionSeconds}
          onHeartRateTransitionSecondsChange={setPatientTransitionSeconds}
          onPatientSnapshot={(patient) => setPatientState((current) => {
            const next = { ...current, ...patient }
            // Cloudflare can broadcast a new revision every simulated second
            // even if the monitor projection has not changed. Avoid forcing an
            // expensive React monitor redraw for an identical patient value.
            return JSON.stringify(next) === JSON.stringify(current) ? current : next
          })}
          onVolatileSnapshot={setV2EtSevo}
          onMonitorSnapshot={setV2MonitorState}
          onRespiratorySnapshot={setV2RespiratoryState}
          tofRequestRef={v2TofRequestRef}
          ventilatorRequestRef={v2VentilatorRequestRef}
          alarmRequestRef={v2AlarmRequestRef}
          onAlarmSnapshot={setV2AlarmState}
        />
        </Profiler>
      )}
      <TeachingCandidateOverlay
        role={teachingSession.role}
        prompt={teachingPrompts.activePrompt}
        myResponse={teachingPrompts.myResponse}
        busy={teachingPrompts.busy}
        error={teachingPrompts.error}
        onSubmit={teachingPrompts.submitResponse}
      />
      <TeachingMediaCandidateOverlay role={teachingSession.role} presentation={liveTeachingMedia.activePresentation} />
      <Profiler id="anaesth-v2-topbar" onRender={onV2Profile}>
      <EdumonTopBar
        module={module}
        simulationPaused={v2PreviewEnabled ? !v2RespiratoryState.clockRunning : simulationPaused}
        simulationSpeed={v2PreviewEnabled ? v2RespiratoryState.clockSpeed as EdumonSimulationSpeed : simulationSpeed}
        elapsedSeconds={v2PreviewEnabled ? v2RespiratoryState.simulationTime ?? 0 : lessonMs === undefined ? elapsed : lessonMs / 1000}
        onPausedChange={setSimulationPaused}
        beforeReset={connection?.simulation.reset}
        onSpeedChange={setSimulationSpeed}
        pauseLocked={following}
        speedLocked={following || isTeachingFollower}
        simulationControlsLocked={following || candidateLocked || v2PreviewEnabled}
        onScenario={() => setTopPanel('scenario')}
        accountAction={<InstructorAccountButton auth={accountAuth} />}
        diagnosticsAction={<>
          {connection && <a className="top-about-button simulation-connection" href={lobby} title="Return to simulation lobby">
            <span role="status">{connection.message}</span> · Lobby
          </a>}
          <SimulationDiagnosticsMenu actions={edumonDiagnosticActions} />
        </>}
        onAbout={() => setTopPanel('about')}
      />
      </Profiler>

      <SimulationWorkspaceShell
        // Temporarily disable the Anaesth Monitor/Instructor selector. The shared
        // shell also forces stale ?view=instructor links back to Monitor.
        instructorVisible={module.id !== 'ana'}
        workspaceClassName="edumon-workspace"
        switcherClassName="edumon-mobile-workspace-switcher"
        displayPageClassName="mobile-page-monitor"
        controlsPageClassName="mobile-page-controls"
        displayLabel="Display"
        controlsLabel="Controls"
        ariaLabel="EDUMON workspace pages"
        allowSwipeFromCanvas
        display={(
        <Profiler id="anaesth-v2-console" onRender={onV2Profile}>
        <SimulationConsoleShell
          ariaLabel={`${module.productName} patient monitor`}
          className="edumon-console"
          hardwareControls={<SimulationHardwareControls
            className="edumon-console-top-actions"
            laserActive={laserActive}
            onLaserToggle={toggleLaser}
            laserDisabled={displayControls.laserDisabled}
            frozen={frozen}
            onFreezeToggle={toggleFreeze}
            freezeDisabled={displayControls.freezeDisabled}
            alarmSilenced={Boolean(v2PreviewEnabled && v2AlarmState?.silenced) || alarmController.silenced}
            alarmDisabled={v2PreviewEnabled && v2AlarmState?.role !== 'instructor'}
            alarmLabel={v2PreviewEnabled ? v2SilenceLabel : alarmController.silenceLabel}
            onAlarmSilence={silenceAlarm}
            alarmTimerClassName="edumon-alarm-silence-timer"
          />}
          status={<div className="alarm-row"><div className="alarm-slot" aria-live="polite"><SharedAlarmBanner level={alarmController.level} labels={alarmController.labels} silenced={Boolean(v2PreviewEnabled && v2AlarmState?.silenced) || alarmController.silenced} /></div></div>}
          display={<div className="edumon-monitor-body monitor-rows">
            {v2PreviewEnabled
              ? <AnaesthV2WaveformRenderer patient={effectivePatientState} frozen={frozen}
                  paused={!v2RespiratoryState.clockRunning} speed={v2RespiratoryState.clockSpeed} initialTime={TRACE_WINDOW_SECONDS} />
              : <div className="edumon-waveform-area waveforms">
                  {TRACE_SPECS.map((spec) => <TraceCanvas key={spec.key} samples={samples} spec={spec} />)}
                  {frozen && <div className="edumon-freeze-indicator">FROZEN</div>}
                </div>}

            <aside className="edumon-measurements metrics-panel" aria-label="Measured values">
              <div className="metrics-actions">
                <button className="metrics-alarm-limits" type="button" disabled={alarmController.candidateLocked || (v2PreviewEnabled && v2AlarmState?.role !== 'instructor')} onClick={() => setAlarmLimitsOpen(true)} title={alarmController.candidateLocked ? 'Alarm limits controlled by instructor' : 'Set alarm limits'}>Alarm limits</button>
              </div>
              <ValuePanel label="HR" value={measurements.heartRate == null ? '—' : `${measurements.heartRate}`} unit="bpm" className="ecg" />
              <ValuePanel label="ART" value={measurements.systolicPressure == null ? '—/—' : `${measurements.systolicPressure}/${measurements.diastolicPressure}`} unit="mmHg" detail={measurements.meanPressure == null ? 'MAP —' : `MAP ${measurements.meanPressure}`} className="art" />
              <ValuePanel label="SpO₂" value={measurements.spo2 == null ? '—' : `${measurements.spo2}`} unit="%" className="spo2" />
            </aside>
            <TeachingLaserPointerSurface managedClock={productId === 'anaesth'} role={teachingSession.role} sessionId={teachingSession.session?.id ?? null} enabled={laserActive} onEnabledChange={setLaserActive} />
            <EdumonAlarmLimitsDialog
              defaults={sessionAlarms.pin.limits}
              resetDisabled={link?.role === 'candidate' || alarmResetLocked(teachingSession.role, teachingSession.runtimeMode)}
              placement={extendedLimits ? { platform: productId, measurements: module.monitorProfile.common.measurements } : undefined}
              onAdjustmentComplete={extendedLimits ? (key, from, to) => {
                const adjustment = { key, from, to, simulationTime: elapsed }
                if (link) connection?.completeAlarmLimit(adjustment)
                else recordStandaloneLimit(adjustment)
              } : undefined}
              open={alarmLimitsOpen} limits={alarmLimits} disabled={alarmController.candidateLocked || (v2PreviewEnabled && v2AlarmState?.role !== 'instructor')} contained onChange={next => {
              if (v2PreviewEnabled) {
                if (v2AlarmState?.role === 'instructor' && v2AlarmState.limits)
                  v2AlarmRequestRef.current?.('alarm.limits.set', { ...v2AlarmState.limits, ...legacyAlarmLimits.restore(next) })
              } else {
                setAlarmLimits(next)
                connection?.changeAlarmLimits(next)
              }
            }} onClose={() => setAlarmLimitsOpen(false)} />
          </div>}
          footer={<div className="edumon-control-strip edumon-control-strip-with-ventilator" aria-label="Monitor controls">
            <button type="button" className="edumon-control-tile disabled" disabled title="NIBP will be enabled in a later EDUMON milestone"><span>NIBP</span><strong>Inactive</strong><small>Manual / cycle</small></button>
            {module.auxiliaryMonitors.map((item) => (
              <button key={item.id} type="button" className="edumon-control-tile" onClick={() => setAuxiliaryMonitor(item.id)}><span>Extra monitor</span><strong>{item.shortLabel}</strong><small>{item.description}</small></button>
            ))}
            <EdumonMonitorVentilatorStrip patientState={link ? patientState : effectivePatientState} onPatientStateChange={setPatientState}
              linkedSimulation={Boolean(link)}
              onVentilatorInput={following ? connection?.requestSetting : undefined}
              v2RespiratoryState={v2PreviewEnabled ? v2RespiratoryState : undefined}
              onV2VentilatorChange={v2PreviewEnabled && v2AlarmState?.role ? change => v2VentilatorRequestRef.current?.(change) : undefined} />
          </div>}
        />
        </Profiler>
        )}
        controls={(
          <LinkedWaveformFreeze.Provider value={link ? frozen : null}>
          <Profiler id="anaesth-v2-controls" onRender={onV2Profile}>
            <EdumonWorkspacePanel
              patientState={effectivePatientState}
              devicePatientState={link ? patientState : undefined}
              patientTargets={module.id === 'ana' && !following && !v2PreviewEnabled ? {
                value: patientState,
                set: setPatientState,
              } : undefined}
              onPatientStateChange={setPatientState}
              transitionSeconds={patientTransitionSeconds}
              onTransitionSecondsChange={setPatientTransitionSeconds}
              teachingHost={teachingHost}
              actionsOnly={following}
              autoDepth={autoDepth}
              bisSource={bisSource}
              localRecoveryTime={localRecoveryTime}
              simulation={connection?.simulation}
              configuredDisplay={Boolean(displayPin || connection?.simulation.localMonitor?.configured)}
              simulationFiSevo={link ? {
                role: link.role,
                value: patientState.anaestheticGases?.fiSevoPercent ?? 0,
                pending: following ? connection?.pendingFiSevo : undefined,
                input: value => {
                  if (following) connection?.requestSetting({ setting: 'fiSevo', value })
                  else setPatientState(previous => withFiSevo(previous, value))
                },
              } : undefined}
              teachingRole={teachingSession.role}
              teachingSessionId={teachingSession.session?.id ?? null}
              candidateCount={candidateCount}
              patientControlsLocked={candidateLocked || v2PreviewEnabled}
              deviceControlsLocked={v2PreviewEnabled && !v2AlarmState?.role}
              v2VolatileState={v2PreviewEnabled ? { etSevoPercent: v2EtSevo } : undefined}
              v2MonitorState={v2PreviewEnabled ? v2MonitorState : undefined}
              v2RespiratoryState={v2PreviewEnabled ? v2RespiratoryState : undefined}
              onV2TofMeasure={v2PreviewEnabled && v2TofRequestRef.current ? () => v2TofRequestRef.current?.() : undefined}
              onV2VentilatorChange={v2PreviewEnabled && v2AlarmState?.role ? change => v2VentilatorRequestRef.current?.(change) : undefined}
              nibpTimeMs={elapsed * 1000}
              v2NibpReading={v2PreviewEnabled ? v2AlarmState?.nibpReading ?? null : undefined}
              onV2NibpMeasure={v2PreviewEnabled ? () => v2AlarmRequestRef.current?.('monitor.nibp.measure', {}) : undefined}
              sessionPanel={sessionPanel}
              meanPressure={measurements.meanPressure}
            />
          </Profiler>
          </LinkedWaveformFreeze.Provider>
        )}
      />

      {candidateView && state && <SharedScenarioRuntimePanel
        key={state.runId + ':' + panelKey}
        simulationRole="candidate"
        scenarioName={candidateView.name} stageName={candidateView.stage}
        stageNumber={candidateView.number} stageCount={candidateView.total}
        complete={candidateView.complete}
        content={candidateView.question ? { kind: 'question', question: {
          ...candidateView.question, kind: 'poll', correctOptionId: null, explanation: null,
        } } : candidateView.media ? { kind: 'media', media: {
          title: candidateView.media.title, mediaKind: candidateView.media.kind, storagePath: '', mimeType: '',
        } } : undefined}
        standalone={{ runId: state.runId, visit: state.visit, answerId: state.answer ?? candidateView.answered,
          mediaAcknowledged: candidateView.mediaAcknowledged || state.mediaResponse === 'acknowledged',
          mediaEnded: candidateView.mediaEnded || state.mediaResponse === 'ended',
          mediaPosition: candidateMedia?.position, saveMediaPosition: candidateMedia?.savePosition,
          delivery: candidateMedia && {
            load: candidateMedia.load, available: state.mediaAvailable,
            busy: !connection?.ready || Boolean(connection?.scenarioBusy || state.mediaResponse),
            retry: () => connection?.simulationScenario.media('retry'),
          },
          answer: async id => connection?.simulationScenario.answer(id) ?? false,
          media: async event => connection?.simulationScenario.media(event) ?? false }}
      />}
      {scenarioRuntime.error && <div role="alert">{scenarioRuntime.error}</div>}
      {scenarioRuntime.scenario && scenarioRuntime.stage && scenarioRuntime.status !== 'idle' && (
        <SharedScenarioRuntimePanel
          key={linked ? record?.scope.runId + ':' + panelKey : selfDirected.run?.runId ?? scenarioRuntime.standalone?.runId}
          simulationRole={linked ? 'instructor' : undefined}
          overrideStages={linked ? scenarioRuntime.scenario.stages.map(stage => ({ id: stage.id, name: stage.name })) : undefined}
          onOverride={id => scenarioRuntime.goToStage(id, elapsed)}
          onEnd={linked ? stopLinkedScenario : undefined}
          standalone={scenarioRuntime.standalone}
          assessmentRunId={selfDirected.run?.runId}
          scenarioName={scenarioRuntime.scenario.name}
          stageName={scenarioRuntime.stage.name}
          stageNumber={scenarioRuntime.stageIndex + 1}
          stageCount={scenarioRuntime.scenario.stages.length}
          instructions={scenarioRuntime.stage.notes}
          content={scenarioRuntime.stage.content}
          selfDirected={selfDirected.active}
          complete={Boolean(selfDirected.active || scenarioRuntime.standalone) && scenarioRuntime.status === 'complete'}
          branchActions={scenarioRuntime.standalone ? (scenarioRuntime.scenario.branches ?? [])
            .filter(b => b.enabled !== false && (!b.fromStageId || b.fromStageId === scenarioRuntime.stage?.id) &&
              (b.triggers?.length ? b.triggers : [b.trigger]).every(t => t.type === 'manual'))
            .map((b, index) => ({
              id: b.id ?? String(index), label: b.label || 'Choose path',
              targetLabel: scenarioRuntime.scenario?.stages.find(s => s.id === b.toStageId)?.name,
              onSelect: async () => { await scenarioRuntime.standalone?.choose(b.id ?? 'branch-' + scenarioRuntime.scenario?.branches?.indexOf(b)) },
            })) : undefined}
          manualAdvanceAvailable={scenarioRuntime.stage.triggers.some((trigger) => trigger.type === 'manual')}
          onAdvance={async () => { await scenarioRuntime.advance(elapsed) }}
          onQuestionResult={(answered, correct) => setScenarioQuestionState({ answered, correct })}
          onMediaEvent={(event) => setScenarioMediaState((current) => event === 'ended' ? { ...current, ended: true } : { ...current, acknowledged: true })}
          onClose={linked ? undefined : () => { if (selfDirected.active) selfDirected.clear(); else scenarioRuntime.stop() }}
        />
      )}

      {selectedAuxiliary && auxiliaryMonitor && (
        <SecondaryMonitorSurface title={selectedAuxiliary.label} onClose={() => setAuxiliaryMonitor(null)}>
          {auxiliaryMonitor === 'ana-gases' && <GasMonitorPreview />}
          {auxiliaryMonitor === 'icu-neuro' && <NeuroMonitorPreview map={measurements.meanPressure} />}
          {auxiliaryMonitor === 'trends' && <TrendsPreview />}
          {auxiliaryMonitor === 'teaching' && <EdumonTeachingLibraries host={teachingHost} role={teachingSession.role} sessionId={teachingSession.session?.id ?? null} candidateCount={candidateCount} />}
        </SecondaryMonitorSurface>
      )}

      {!v2PreviewEnabled && topPanel === 'scenario' && <SecondaryMonitorSurface title={teachingSession.role === 'candidate' || selfDirected.active ? 'Session details' : 'Scenarios and sessions'} onClose={() => setTopPanel(null)}>
        {selfDirected.active ? (
          <section className="candidate-session-body">
            <h3>Self-directed learning</h3>
            <p>Mode: Self-directed learning</p>
            <p>Assignment key: <strong>{selfDirected.run?.accessCode ?? '—'}</strong></p>
            <p>Scenario: {selfDirected.run?.title ?? '—'}</p>
            <p>This scenario progresses without a live instructor.</p>
          </section>
        ) : sessionPanel}
      </SecondaryMonitorSurface>}
      <InstructorAccountDialog auth={accountAuth} locked={accountChangeLocked} />
      <SimulationAboutDialog open={topPanel === 'about'} productLabel={module.productName} title={module.subtitle} description="An interactive patient-monitor simulator for anaesthesia, acute care and intensive-care education." version={EDUMON_APP_VERSION} onClose={() => setTopPanel(null)} wakeLock={screenWakeLock} diagnostics={edumonDiagnosticActions} />
      {pause.toast}
    </main>
    </PauseContext.Provider>
    </Profiler>
  )
}

export function EdumonApp() {
  const moduleId = moduleFromPath(window.location.pathname)
  if (!moduleId) return <EdumonLanding />
  const params = new URLSearchParams(location.search)
  const simulation = moduleId === 'ana' && params.has('simulation')
  const link = simulation && [...params.keys()].length === 1 ? monitorLink() : null
  if (simulation && !link) return <main className="session-launcher">
    <p role="alert">No connected simulation in this tab. Open the simulator from your lobby.</p>
    <a href={lobbyPath + (params.get('simulation') === 'candidate' ? '&join=1' : '')}>Return to lobby</a>
  </main>
  return <EdumonMonitor module={EDUMON_MODULES[moduleId]} link={link} />
}
