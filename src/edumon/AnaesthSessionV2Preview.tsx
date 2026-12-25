import { QRCodeSVG } from 'qrcode.react'
import { cloudEntry } from '../session-v2/cloudEntry'
import { candidateInvitationUrl } from '../session-v2/cloudInvitation.mjs'
import { connectCloudSession } from '../session-v2/cloudConnection.mjs'
import { readLocalSelection, saveLocalSelection } from '../session-v2/localSessionPreferences.mjs'
import { OfflineStatus } from '../offline/OfflineStatus'
import { createAutomaticCandidateTransport } from '../session-v2/automaticPairing.mjs'
import { createCandidatePeerTransport } from '../session-v2/peerSession.mjs'
import { createLocalSessionTransport } from '../session-v2/localSessionTransport.mjs'
import { encodeV2WebSocketSecret } from '../session-v2/websocketAuth.mjs'
import { useEffect, useRef, useState } from 'react'
import type { MonitorPatientState } from './types'
import { EDUMON_APP_VERSION } from './appVersion'
import { setWaveformDiagnosticsEnabled, waveformDiagnosticsEnabled, recordV2SnapshotDiagnostic, recordWaveformDiagnostic, getWaveformDiagnostics, clearWaveformDiagnostics, exportWaveformDiagnostics, type V2WaveformDiagnostic } from './v2WaveformDiagnostics'

// A PR number is not a build identifier: a deployment may contain later
// commits and a squash-merge creates a new SHA. Show the exact built source
// revision and build time. PR #476 introduced this provenance display.
const V2_BUILD_SHA = import.meta.env.VITE_BUILD_SHA || 'unknown'
const V2_BUILD_TIME = import.meta.env.VITE_BUILD_TIME || 'unknown'
const BUILD_MARKER = `EDUMON ${EDUMON_APP_VERSION} · build ${V2_BUILD_SHA.slice(0, 12)} · ${V2_BUILD_TIME} · marker PR #476`

export type SessionV2AlarmRuntime = {
  limits: Record<string, number>;
  display: Record<string, boolean>;
  evaluations: Array<{ key: string; label: string; active: boolean; eligible: boolean;
    priority: 'warning' | 'critical'; immediateCritical: boolean }>;
  nibpReading: { systolic: number; diastolic: number; mean: number; measuredAtSimulationTime: number } | null;
  silenced: boolean;
  silencedUntilSimulationTime: number;
  role: 'instructor' | 'candidate' | null;
}
export type SessionV2VentilatorChange =
  | { type: 'mode'; mode: string }
  | { type: 'setting'; path: string; value: number }
export type SessionV2RespiratoryRuntime = { estimatedEtCo2MmHg: number | null; respiratoryRate: number | null;
  spo2Percent: number | null;
  tidalVolumeMl: number | null; simulationTime: number | null;
  expiratoryResistanceCmH2OLs: number | null; peakAirwayPressureCmH2O: number | null;
  clockRunning: boolean; clockSpeed: number }
export type SessionV2MonitorRuntime = { bisValue: number | null; simulationTime: number | null;
  measuredHeartRate: number | null;
  tofReading: { count: number; ratio: number; measuredAtSimulationTime: number } | null }
type SessionV2ActionLibrary = { version: number; source: string;
  actions: Array<{ id: string; name: string; kind: string; candidateAccess: string; mode: string }> }
type SessionV2Snapshot = {
  session: { id: string; epoch: number; revision: number; status: string; mode: string }
  runtimes: Array<{ id: string; state: { monitorProjection?: Partial<MonitorPatientState>; gasRuntime?: { etSevoPercent: number }; respiratoryRuntime?: { estimatedEtCo2MmHg: number; respiratoryRate: number; tidalVolumeMl: number; spo2Percent: number; expiratoryResistanceCmH2OLs: number; peakAirwayPressureCmH2O: number }; bronchospasmRuntime?: { targetSeverityPercent: number; effectiveSeverityPercent: number }; alarmRuntime?: Omit<SessionV2AlarmRuntime, 'display' | 'role'>; display?: Record<string, boolean>; monitorRuntime?: { bisValue: number; tofReading: { count: number; ratio: number; measuredAtSimulationTime: number } | null }; effectIndicators?: { neuromuscularBlockPercent: number }; actionRuntime?: { simulationTime: number; activeEffects: Array<{ actionId: string; startedAtSimulationTime: number; effect: { target: string; onsetSeconds: number } }> }; patient?: Partial<MonitorPatientState> & {
    anaestheticGases?: { fiSevoPercent?: number }
  } } }>
}
type ClockControl = { running: boolean; speed: number }
type Status = 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'disconnecting' | 'error'

/**
 * Opt-in v2 authority panel. Normal v1 paths do not instantiate this.
 * This panel may update the monitor's patient input from canonical v2 state;
 * it does not claim to synchronize the full physiology, waveform phase or UI.
 */
export function AnaesthSessionV2Preview({
  onPatientSnapshot,
  heartRateTransitionSeconds,
  onHeartRateTransitionSecondsChange,
  onVolatileSnapshot,
  onMonitorSnapshot,
  onRespiratorySnapshot,
  tofRequestRef,
  ventilatorRequestRef,
  onAlarmSnapshot,
  alarmRequestRef,
}: {
  onPatientSnapshot: (patient: Partial<MonitorPatientState>) => void
  heartRateTransitionSeconds: number
  onHeartRateTransitionSecondsChange: (seconds: number) => void
  onVolatileSnapshot: (etSevoPercent: number | null) => void
  onMonitorSnapshot: (state: SessionV2MonitorRuntime) => void
  onRespiratorySnapshot: (state: SessionV2RespiratoryRuntime) => void
  tofRequestRef: { current: (() => void) | null }
  ventilatorRequestRef: { current: ((change: SessionV2VentilatorChange) => void) | null }
  onAlarmSnapshot: (state: SessionV2AlarmRuntime | null) => void
  alarmRequestRef: { current: ((type: string, payload: object) => void) | null }
}) {
  const [hostMode, setHostMode] = useState<'cloud' | 'local' | 'peer'>(() => cloudEntry ? 'cloud' : location.hash.startsWith('#local-pair=') ? 'peer' : (readLocalSelection()?.mode ?? 'cloud'))
  const [pairingInput, setPairingInput] = useState(() => location.hash.startsWith('#local-pair=') ? location.href : '')
  const [candidateLink, setCandidateLink] = useState('')
  const [pairingOutput, setPairingOutput] = useState('')
  const [pairingStatus, setPairingStatus] = useState('')
  const [pairingBusy, setPairingBusy] = useState(false)
  const [cloudLink, setCloudLink] = useState('')
  const [invitePending, setInvitePending] = useState(false)
  const endpoint = `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/api/session-v2/ws`
  const [sessionId, setSessionId] = useState(() => cloudEntry?.sessionId ?? readLocalSelection()?.sessionId ?? 'ana-preview')
  const [secret, setSecret] = useState('')
  const [status, setStatus] = useState<Status>('disconnected')
  const [previewExpanded, setPreviewExpanded] = useState(() => Boolean(cloudEntry) || location.hash.startsWith('#local-pair=') || Boolean(readLocalSelection()))
  const [diagnosticsEnabled, setDiagnosticsEnabled] = useState(false)
  const [liveDiagnosticsPreview, setLiveDiagnosticsPreview] = useState(true)
  const [isolateSnapshotUiUpdates, setIsolateSnapshotUiUpdates] = useState(false)
  const [diagnosticsEntries, setDiagnosticsEntries] = useState<readonly V2WaveformDiagnostic[]>([])
  const [diagnosticsMessage, setDiagnosticsMessage] = useState('')
  const [message, setMessage] = useState('Experimental Cloudflare v2 preview; v1 remains in use for regular sessions.')
  const [snapshot, setSnapshot] = useState<SessionV2Snapshot | null>(null)
  const [actionLibrary, setActionLibrary] = useState<SessionV2ActionLibrary | null>(null)
  const [selectedAction, setSelectedAction] = useState('propofol')
  const [verifiedRole, setVerifiedRole] = useState<'instructor' | 'candidate' | null>(null)
  const [resetPending, setResetPending] = useState(false)
  const [clock, setClock] = useState<ClockControl>({ running: false, speed: 1 })
  const [newHeartRate, setNewHeartRate] = useState(90)
  const [newFiSevo, setNewFiSevo] = useState(0)
  const [bronchospasmSeverity, setBronchospasmSeverity] = useState(0)
  const lastBronchospasmTargetRef = useRef<number | null>(null)
  const lastBronchospasmSentRef = useRef<number | null>(null)
  const lastAuthoritativeFiSevoRef = useRef<number | null>(null)
  const socketRef = useRef<WebSocket | ReturnType<typeof createLocalSessionTransport> | null>(null)
  const stopCloudRef = useRef<(() => void) | null>(null)
  const closedRef = useRef(true)
  const attemptRef = useRef(0)
  const sequenceRef = useRef(0)
  const snapshotRef = useRef<SessionV2Snapshot | null>(null)
  const isolateSnapshotUiUpdatesRef = useRef(false)
  const verifiedRoleRef = useRef<'instructor' | 'candidate' | null>(null)
  const patientCallbackRef = useRef(onPatientSnapshot)
  const volatileCallbackRef = useRef(onVolatileSnapshot)
  const monitorCallbackRef = useRef(onMonitorSnapshot)
  const respiratoryCallbackRef = useRef(onRespiratorySnapshot)
  const alarmCallbackRef = useRef(onAlarmSnapshot)
  patientCallbackRef.current = onPatientSnapshot
  volatileCallbackRef.current = onVolatileSnapshot
  monitorCallbackRef.current = onMonitorSnapshot
  respiratoryCallbackRef.current = onRespiratorySnapshot
  alarmCallbackRef.current = onAlarmSnapshot

  useEffect(() => () => {
    closedRef.current = true
    attemptRef.current += 1
    stopCloudRef.current?.()
    socketRef.current?.close()
    setWaveformDiagnosticsEnabled(false)
  }, [])

  useEffect(() => {
    if (!diagnosticsEnabled) return
    let observer: PerformanceObserver | null = null
    let longFrameObserver: PerformanceObserver | null = null
    try {
      if (typeof PerformanceObserver !== 'undefined' &&
          PerformanceObserver.supportedEntryTypes.includes('longtask')) {
        observer = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            recordWaveformDiagnostic('browser-long-task', {
              startAtMs: Math.round(entry.startTime * 10) / 10,
              durationMs: Math.round(entry.duration * 10) / 10,
              attributionCount: Array.isArray((entry as PerformanceEntry & { attribution?: unknown[] }).attribution)
                ? (entry as PerformanceEntry & { attribution: unknown[] }).attribution.length : 0,
            })
          }
        })
        observer.observe({ entryTypes: ['longtask'] })
      }
    } catch { /* Optional browser API; RAF diagnostics remain available. */ }
    try {
      if (typeof PerformanceObserver !== 'undefined' &&
          PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
        longFrameObserver = new PerformanceObserver(list => {
          for (const entry of list.getEntries()) {
            const frame = entry as PerformanceEntry & {
              blockingDuration?: number
              renderStart?: number
              styleAndLayoutStart?: number
              scripts?: Array<PerformanceEntry & {
                invoker?: string
                invokerType?: string
                sourceFunctionName?: string
                sourceURL?: string
                forcedStyleAndLayoutDuration?: number
                pauseDuration?: number
              }>
            }
            const scripts = (frame.scripts ?? []).slice(0, 8).map(script => {
              // Keep the bundle filename for source mapping, but omit origin,
              // query string and fragment from this manually exported log.
              let sourceFile = ''
              if (script.sourceURL) {
                try {
                  sourceFile = new URL(script.sourceURL, window.location.href)
                    .pathname.split('/').filter(Boolean).pop() ?? ''
                } catch { /* Missing/invalid source URL is represented as empty. */ }
              }
              return {
                durationMs: Math.round(script.duration * 10) / 10,
                invoker: (script.invoker ?? '').slice(0, 100),
                invokerType: (script.invokerType ?? '').slice(0, 40),
                functionName: (script.sourceFunctionName ?? '').slice(0, 100),
                sourceFile,
                forcedLayoutMs: Math.round((script.forcedStyleAndLayoutDuration ?? 0) * 10) / 10,
                pauseMs: Math.round((script.pauseDuration ?? 0) * 10) / 10,
              }
            })
            recordWaveformDiagnostic('browser-long-animation-frame', {
              startAtMs: Math.round(entry.startTime * 10) / 10,
              durationMs: Math.round(entry.duration * 10) / 10,
              blockingDurationMs: Math.round((frame.blockingDuration ?? 0) * 10) / 10,
              renderDurationMs: frame.renderStart
                ? Math.round((entry.startTime + entry.duration - frame.renderStart) * 10) / 10 : 0,
              styleAndLayoutMs: frame.styleAndLayoutStart
                ? Math.round((entry.startTime + entry.duration - frame.styleAndLayoutStart) * 10) / 10 : 0,
              scriptCount: frame.scripts?.length ?? 0,
              scripts: JSON.stringify(scripts),
            })
          }
        })
        longFrameObserver.observe({ type: 'long-animation-frame' })
      }
    } catch { /* Chrome's LoAF attribution is optional; long-task logging remains. */ }
    return () => { observer?.disconnect(); longFrameObserver?.disconnect() }
  }, [diagnosticsEnabled])

  // The periodic UI refresh itself schedules React work during a capture.
  // Keep recording independent so it can be disabled as an A/B isolation
  // experiment without losing events from the in-memory diagnostic buffer.
  useEffect(() => {
    if (!diagnosticsEnabled || !liveDiagnosticsPreview) return
    const refresh = () => setDiagnosticsEntries([...getWaveformDiagnostics()].slice(-20).reverse())
    refresh()
    const interval = window.setInterval(refresh, 800)
    return () => window.clearInterval(interval)
  }, [diagnosticsEnabled, liveDiagnosticsPreview])

  const refreshDiagnosticsPreview = () =>
    setDiagnosticsEntries([...getWaveformDiagnostics()].slice(-20).reverse())

  // Periodic baseline evidence is needed even while the canonical clock is
  // paused: no snapshots or slow frames is itself meaningful.
  useEffect(() => {
    if (!diagnosticsEnabled) return
    const heartbeat = () => recordWaveformDiagnostic('diagnostic-heartbeat', {
      clockRunning: clock.running,
      clockSpeed: clock.speed,
      connection: status,
      captureActive: true,
    })
    heartbeat()
    const timer = window.setInterval(heartbeat, 1000)
    return () => window.clearInterval(timer)
  }, [diagnosticsEnabled, clock.running, clock.speed, status])

  const toggleDiagnostics = () => {
    const next = !diagnosticsEnabled
    setWaveformDiagnosticsEnabled(next)
    setDiagnosticsEnabled(next)
    if (next) recordWaveformDiagnostic('diagnostic-config', {
      liveLogPreview: liveDiagnosticsPreview,
      isolateSnapshotUiUpdates: isolateSnapshotUiUpdatesRef.current,
    })
    setDiagnosticsMessage(next ? 'Capturing locally; reproduce the pause, then copy the log.' : 'Capture stopped.')
    setDiagnosticsEntries([...getWaveformDiagnostics()].slice(-20).reverse())
  }
  const toggleSnapshotUiIsolation = (enabled: boolean) => {
    isolateSnapshotUiUpdatesRef.current = enabled
    setIsolateSnapshotUiUpdates(enabled)
    if (waveformDiagnosticsEnabled()) recordWaveformDiagnostic('diagnostic-config', {
      liveLogPreview: liveDiagnosticsPreview,
      isolateSnapshotUiUpdates: enabled,
    })
  }
  const toggleLiveDiagnosticsPreview = (enabled: boolean) => {
    setLiveDiagnosticsPreview(enabled)
    if (waveformDiagnosticsEnabled()) recordWaveformDiagnostic('diagnostic-config', {
      liveLogPreview: enabled,
      isolateSnapshotUiUpdates: isolateSnapshotUiUpdatesRef.current,
    })
  }
  const copyDiagnostics = async () => {
    try {
      await navigator.clipboard.writeText(exportWaveformDiagnostics(BUILD_MARKER))
      setDiagnosticsMessage(`Copied ${getWaveformDiagnostics().length} diagnostic events. No session credentials included.`)
    } catch {
      setDiagnosticsMessage('Clipboard unavailable. Use the Export diagnostics button instead.')
    }
  }
  const exportDiagnostics = () => {
    const blob = new Blob([exportWaveformDiagnostics(BUILD_MARKER)], { type: 'application/json' })
    const uri = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = uri
    anchor.download = 'loppjusim-v2-waveform-diagnostics.json'
    anchor.click()
    URL.revokeObjectURL(uri)
  }

  const receiveSnapshot = (next: SessionV2Snapshot, authorityClock: ClockControl = { running: false, speed: 1 }) => {
    if (!next?.session || !Array.isArray(next.runtimes)) return
    const measuring = waveformDiagnosticsEnabled()
    const snapshotStarted = measuring ? performance.now() : 0
    const previous = snapshotRef.current
    if (previous && next.session.epoch < previous.session.epoch) return
    if (previous && next.session.epoch === previous.session.epoch &&
        next.session.revision < previous.session.revision) return
    snapshotRef.current = next
    const isolateUi = isolateSnapshotUiUpdatesRef.current
    if (!isolateUi) setSnapshot(next)
    const runtime = next.runtimes.find(item => item.id === 'main')?.state
    const patient = runtime?.monitorProjection ?? runtime?.patient
    // A form value is only a draft. Seed it from the first authoritative
    // snapshot and again when canonical FiSevo changes (including reset), but
    // never overwrite an unsent edit on each automatic clock tick.
    const actualFiSevo = runtime?.patient?.anaestheticGases?.fiSevoPercent
    if (!isolateUi && typeof actualFiSevo === 'number' && Number.isFinite(actualFiSevo) &&
      lastAuthoritativeFiSevoRef.current !== actualFiSevo) {
      lastAuthoritativeFiSevoRef.current = actualFiSevo
      setNewFiSevo(actualFiSevo)
    }
    if (patient && !isolateUi) patientCallbackRef.current(patient)
    // The full monitor's gas footer must consume the same canonical value
    // as this preview. Do not let its separate v1 animation clock run here.
    const etSevo = runtime?.gasRuntime?.etSevoPercent
    if (!isolateUi)
      volatileCallbackRef.current(typeof etSevo === 'number' && Number.isFinite(etSevo) ? etSevo : null)
    const actualBronchospasmTarget = runtime?.bronchospasmRuntime?.targetSeverityPercent
    if (!isolateUi && typeof actualBronchospasmTarget === 'number' &&
        lastBronchospasmTargetRef.current !== actualBronchospasmTarget) {
      lastBronchospasmTargetRef.current = actualBronchospasmTarget
      setBronchospasmSeverity(actualBronchospasmTarget)
    }
    if (!isolateUi) respiratoryCallbackRef.current({
      expiratoryResistanceCmH2OLs: runtime?.respiratoryRuntime?.expiratoryResistanceCmH2OLs ?? null,
      peakAirwayPressureCmH2O: runtime?.respiratoryRuntime?.peakAirwayPressureCmH2O ?? null,
      estimatedEtCo2MmHg: runtime?.respiratoryRuntime?.estimatedEtCo2MmHg ?? null,
      spo2Percent: runtime?.respiratoryRuntime?.spo2Percent ?? null,
      respiratoryRate: runtime?.respiratoryRuntime?.respiratoryRate ?? null,
      tidalVolumeMl: runtime?.respiratoryRuntime?.tidalVolumeMl ?? null,
      simulationTime: runtime?.actionRuntime?.simulationTime ?? null,
      clockRunning: authorityClock.running,
      clockSpeed: authorityClock.speed,
    })
    if (!isolateUi && runtime?.alarmRuntime?.limits) alarmCallbackRef.current({
      limits: runtime.alarmRuntime.limits,
      display: runtime.display ?? {},
      evaluations: runtime.alarmRuntime.evaluations ?? [],
      nibpReading: runtime.alarmRuntime.nibpReading ?? null,
      silenced: runtime.alarmRuntime.silenced ?? false,
      silencedUntilSimulationTime: runtime.alarmRuntime.silencedUntilSimulationTime ?? 0,
      role: verifiedRoleRef.current,
    })
    if (!isolateUi) monitorCallbackRef.current({
      // The alarm evaluator uses the same server-projected HR. Do not publish
      // the browser's trailing five-beat average as the v2 numeric monitor HR.
      measuredHeartRate: typeof patient?.heartRate === 'number' && Number.isFinite(patient.heartRate)
        ? patient.heartRate : null,
      bisValue: typeof runtime?.monitorRuntime?.bisValue === 'number' ? runtime.monitorRuntime.bisValue : null,
      simulationTime: runtime?.actionRuntime?.simulationTime ?? null,
      tofReading: runtime?.monitorRuntime?.tofReading ?? null,
    })
    if (measuring) {
      recordV2SnapshotDiagnostic({
        revision: next.session.revision,
        epoch: next.session.epoch,
        simulatedTime: runtime?.actionRuntime?.simulationTime ?? null,
        heartRate: typeof patient?.heartRate === 'number' ? patient.heartRate : null,
        lowHeartRateLimit: runtime?.alarmRuntime?.limits?.heartRateLow ?? null,
        processingMs: Math.round((performance.now() - snapshotStarted) * 10) / 10,
      })
    }
  }
  const connect = (targetSessionId = sessionId) => {
    closedRef.current = false
    attemptRef.current += 1
    const currentAttempt = attemptRef.current
    stopCloudRef.current?.()
    socketRef.current?.close()
    socketRef.current = null
    setCloudLink('')
    setInvitePending(false)
    snapshotRef.current = null
    verifiedRoleRef.current = null
    alarmCallbackRef.current(null)
    lastAuthoritativeFiSevoRef.current = null
    lastBronchospasmTargetRef.current = null
    lastBronchospasmSentRef.current = null
    volatileCallbackRef.current(null)
    monitorCallbackRef.current({ measuredHeartRate: null, bisValue: null, simulationTime: null, tofReading: null })
    respiratoryCallbackRef.current({ estimatedEtCo2MmHg: null, spo2Percent: null, respiratoryRate: null, tidalVolumeMl: null, simulationTime: null, clockRunning: false, clockSpeed: 1, expiratoryResistanceCmH2OLs: null, peakAirwayPressureCmH2O: null })
    setSnapshot(null)
    setActionLibrary(null)
    setVerifiedRole(null)
    setResetPending(false)
    setClock({ running: false, speed: 1 })
    setStatus('connecting')
    setPairingOutput('')
    setMessage(hostMode === 'cloud' ? 'Connecting to Cloudflare authority…' : hostMode === 'peer' ? 'Pairing with instructor…' : 'Opening local authority…')
    if (cloudEntry && !cloudEntry.token) {
      setStatus('error')
      setMessage('Open the original candidate link or ask the instructor for a new one.')
      return
    }
    if (!/^[a-zA-Z0-9_-]{3,80}$/.test(targetSessionId)) {
      setStatus('error')
      setMessage('Invalid session ID')
      return
    }
    let protocol: string
    try {
      protocol = cloudEntry ? 'v2invite.' + cloudEntry.token
        : hostMode === 'cloud' ? encodeV2WebSocketSecret(secret) : 'loppjusim-v2'
    } catch {
      closedRef.current = true
      setStatus('error')
      setMessage('Invalid test secret. Enter a non-empty UTF-8 secret of at most 256 bytes.')
      return
    }
    const receive = (packet: any, socket: WebSocket | ReturnType<typeof createLocalSessionTransport>) => {
      if (closedRef.current || attemptRef.current !== currentAttempt || packet?.protocol !== 2) return
      const recovery = snapshotRef.current !== null
      if (packet.type === 'welcome') {
        saveLocalSelection(hostMode, targetSessionId)
        if (hostMode === 'cloud') {
          // A previous debounced edit must not be sent on the replacement socket.
          lastBronchospasmSentRef.current = null
          lastBronchospasmTargetRef.current = null
          lastAuthoritativeFiSevoRef.current = null
        }
        // A reconnect starts a fresh live view even if a brief isolation
        // experiment was active when the previous socket closed.
        if (isolateSnapshotUiUpdatesRef.current) {
          isolateSnapshotUiUpdatesRef.current = false
          setIsolateSnapshotUiUpdates(false)
        }
        verifiedRoleRef.current = packet.role === 'instructor' || packet.role === 'candidate'
          ? packet.role : null
        setVerifiedRole(verifiedRoleRef.current)
        setStatus('connected')
        if (!recovery) setPreviewExpanded(false)
        setMessage(hostMode !== 'cloud' ? 'Local session · built-in pilot catalogue. Instructor owns simulation; candidate receives canonical state.' : 'Live Cloudflare preview; changes are persisted before acknowledgement.')
        if (packet.actionLibrary) setActionLibrary(packet.actionLibrary as SessionV2ActionLibrary)
        if (packet.clock) setClock(packet.clock as ClockControl)
        receiveSnapshot(packet.snapshot, packet.clock as ClockControl | undefined)
      } else if (packet.type === 'candidate.invitation' && verifiedRoleRef.current === 'instructor') {
        setInvitePending(false)
        setCloudLink(candidateInvitationUrl(location.origin, targetSessionId, packet.token))
        setMessage('Share this link with one candidate. It expires in 12 hours.')
      } else if (packet.type === 'snapshot') {
        if (packet.actionLibrary && !isolateSnapshotUiUpdatesRef.current) setActionLibrary(packet.actionLibrary as SessionV2ActionLibrary)
        if (packet.clock && !isolateSnapshotUiUpdatesRef.current) setClock(packet.clock as ClockControl)
        receiveSnapshot(packet.snapshot, packet.clock as ClockControl | undefined)
      } else if (packet.type === 'clock-receipt') {
        if (packet.clock) setClock(packet.clock as ClockControl)
        setMessage(packet.accepted ? 'Authoritative simulation clock updated.' : 'Clock update failed.')
      } else if (packet.type === 'receipt') {
        if (typeof packet.requestId === 'string' && packet.requestId.startsWith('reset-')) {
          setResetPending(false)
          setMessage(packet.receipt?.accepted
            ? 'Patient reset committed: default values, no active drugs, and simulation time 0. Both screens updated.'
            : `Reset rejected: ${packet.receipt?.reason ?? 'unknown'}`)
        }
        if (!packet.receipt?.accepted && !String(packet.requestId ?? '').startsWith('reset-')) setMessage(`Command rejected: ${packet.receipt?.reason ?? 'unknown'}`)
      } else if (packet.type === 'error') {
        if (packet.requestId?.startsWith('invite-')) setInvitePending(false)
        setMessage(packet.reason === 'lease-held' ? 'The saved session is still owned by another tab or its previous lease. Close that tab, wait 15 seconds, then Connect again.' : `${hostMode !== 'cloud' ? 'Local' : 'Cloud'} authority: ${packet.reason}`)
        if (['unauthenticated', 'not-session-member', 'invalid-session'].includes(packet.reason)) {
          closedRef.current = true
          setStatus('error')
          socket.close()
        }
      }
    }
    if (hostMode === 'cloud') {
      stopCloudRef.current = connectCloudSession({
        endpoint, sessionId: targetSessionId, protocol, expectedRole: cloudEntry ? 'candidate' : undefined,
        onState: (next, message) => {
          socketRef.current = null
          verifiedRoleRef.current = null
          setVerifiedRole(null)
          setStatus(next)
          setMessage(message)
          setResetPending(false)
          setInvitePending(false)
          if (isolateSnapshotUiUpdatesRef.current) {
            isolateSnapshotUiUpdatesRef.current = false
            setIsolateSnapshotUiUpdates(false)
          }
          if (next === 'error') setPreviewExpanded(true)
          if (snapshotRef.current) {
            // Keep the last reading, but freeze the display until a fresh welcome.
            const paused = { running: false, speed: 1 }
            setClock(paused)
            receiveSnapshot(snapshotRef.current, paused)
          }
        },
        onPacket: (packet, socket) => {
          socketRef.current = socket
          receive(packet, socket)
        },
      })
      return
    }
    let socket: ReturnType<typeof createLocalSessionTransport>
    try {
      socket = hostMode === 'peer'
        ? (pairingInput.includes('#local-pair=') ? createAutomaticCandidateTransport(pairingInput.trim()) : createCandidatePeerTransport(pairingInput, setPairingOutput))
        : createLocalSessionTransport(targetSessionId)
    } catch (error) {
      closedRef.current = true
      setStatus('error')
      setMessage(error instanceof Error ? error.message : 'Unable to connect')
      return
    }
    socketRef.current = socket
    const handshakeTimeout = window.setTimeout(() => {
      if (socket.readyState !== WebSocket.CLOSED) {
        setMessage('Connection timed out. Offline candidates need a fresh manual offer/answer; automatic links require internet.')
        socket.close()
      }
    }, hostMode === 'peer' ? 180000 : 10000)
    socket.onopen = () => {
      if (socket.protocol !== 'loppjusim-v2') {
        setMessage('Invalid Session v2 protocol.')
        socket.close(1002, 'Invalid negotiated protocol')
        return
      }
      setMessage('Awaiting canonical session snapshot…')
    }
    socket.onmessage = (event: { data: unknown }) => {
      let packet: any
      try { packet = JSON.parse(String(event.data)) } catch { return }
      if (packet?.type === 'welcome') window.clearTimeout(handshakeTimeout)
      receive(packet, socket)
    }
    socket.onclose = () => {
      window.clearTimeout(handshakeTimeout)
      if (closedRef.current || currentAttempt !== attemptRef.current) return
      closedRef.current = true
      setStatus('error')
      setClock({ running: false, speed: 1 })
      if (snapshotRef.current) receiveSnapshot(snapshotRef.current, { running: false, speed: 1 })
    }
  }
  useEffect(() => {
    if (cloudEntry) connect(cloudEntry.sessionId)
  }, [])
  const disconnect = () => {
    setStatus('disconnecting')
    isolateSnapshotUiUpdatesRef.current = false
    setIsolateSnapshotUiUpdates(false)
    closedRef.current = true
    attemptRef.current += 1
    stopCloudRef.current?.()
    setCloudLink('')
    setInvitePending(false)
    socketRef.current?.close()
    socketRef.current = null
    snapshotRef.current = null
    lastAuthoritativeFiSevoRef.current = null
    lastBronchospasmTargetRef.current = null
    volatileCallbackRef.current(null)
    monitorCallbackRef.current({ measuredHeartRate: null, bisValue: null, simulationTime: null, tofReading: null })
    tofRequestRef.current = null
    ventilatorRequestRef.current = null
    alarmRequestRef.current = null
    alarmCallbackRef.current(null)
    verifiedRoleRef.current = null
    setStatus('disconnected')
    setSnapshot(null)
    setActionLibrary(null)
    setVerifiedRole(null)
    setResetPending(false)
    setClock({ running: false, speed: 1 })
  }
  const command = (type: string, payload: object, requestPrefix = 'cmd') => {
    const socket = socketRef.current
    const epoch = snapshotRef.current?.session.epoch
    if (status !== 'connected' || socket?.readyState !== WebSocket.OPEN || !epoch) return false
    socket.send(JSON.stringify({ protocol: 2, type: 'command',
      requestId: `${requestPrefix}-${++sequenceRef.current}`,
      command: { id: crypto.randomUUID(), epoch, runtimeId: 'main', type, payload },
    }))
    return true
  }
  tofRequestRef.current = status === 'connected' ? () => { command('monitor.tof.measure', {}) } : null
  alarmRequestRef.current = status === 'connected'
    ? (type: string, payload: object) => { command(type, payload) } : null
  ventilatorRequestRef.current = status === 'connected'
    ? (change: SessionV2VentilatorChange) => {
      if (change.type === 'mode') command('device.ventilator.mode.set', { mode: change.mode })
      else command('device.parameter.set', { path: change.path, value: change.value })
    } : null
  useEffect(() => {
    // Debounce command submission, not slider movement. Server owns severity.
    if (status !== 'connected' || verifiedRole !== 'instructor' ||
        bronchospasmSeverity === lastBronchospasmTargetRef.current ||
        bronchospasmSeverity === lastBronchospasmSentRef.current) return
    const handle = window.setTimeout(() => {
      if (socketRef.current?.readyState !== WebSocket.OPEN ||
          snapshotRef.current?.session.epoch == null) return
      socketRef.current.send(JSON.stringify({
        protocol: 2, type: 'command',
        requestId: `event-${++sequenceRef.current}`,
        command: { id: crypto.randomUUID(),
          epoch: snapshotRef.current.session.epoch, runtimeId: 'main',
          type: 'event.bronchospasm.set',
          payload: { severityPercent: bronchospasmSeverity },
        },
      }))
      lastBronchospasmSentRef.current = bronchospasmSeverity
    }, 150)
    return () => window.clearTimeout(handle)
  }, [bronchospasmSeverity, status, verifiedRole])
  const controlClock = (running: boolean, speed = clock.speed) => {
    const socket = socketRef.current
    if (verifiedRole !== 'instructor' || socket?.readyState !== WebSocket.OPEN) return
    socket.send(JSON.stringify({ protocol: 2, type: 'clock.control',
      requestId: `clock-${++sequenceRef.current}`, running, speed }))
  }
  const resetPatient = () => {
    if (verifiedRole !== 'instructor' || resetPending) return
    if (!window.confirm('Reset this session to defaults? This removes ALL active drugs and events, restores baseline patient settings, and rewinds simulation time to zero for everyone connected.')) return
    setResetPending(true)
    if (!command('reset', {}, 'reset')) setResetPending(false)
  }
  const newSession = () => {
    if (verifiedRole !== 'instructor') return
    if (!window.confirm('Create and join a NEW v2 session with default patient values and the latest available action library? The current session remains saved. Candidates need a new invitation.')) return
    const nextId = `ana-${crypto.randomUUID()}`
    // Opening the new room is initiated by the authenticated instructor.
    // Close the old socket and cancel its retry attempts before switching.
    disconnect()
    setSessionId(nextId)
    connect(nextId)
    setMessage(`Creating session ${nextId}. Create a candidate link after connection.`)
  }
  const runtime = snapshot?.runtimes.find(item => item.id === 'main')?.state
  const patient = runtime?.monitorProjection ?? runtime?.patient
  const actionRuntime = runtime?.actionRuntime
  const relaxantEffect = actionRuntime?.activeEffects.find(item => item.actionId === 'relaxant' && item.effect.target === 'neuromuscular.block')
  const relaxantElapsedSeconds = relaxantEffect ? Math.max(0, (actionRuntime?.simulationTime ?? 0) - relaxantEffect.startedAtSimulationTime) : null
  return (
    <section style={{ border: '1px solid #8696a8', borderRadius: 8, padding: 12, margin: '8px 16px', maxWidth: 680,
      maxHeight: '55dvh', overflow: 'auto', flexShrink: 0, overflowWrap: 'anywhere' }}
      aria-label="Experimental Session Engine v2 preview">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <strong>Session Engine v2 — experimental Cloudflare preview</strong>
        <span aria-label="v2 preview build identifier" style={{ fontSize: 11, opacity: 0.8 }}>{BUILD_MARKER}</span>
        <span style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}
          role="status" aria-live="polite" aria-label={`Session connection: ${status}`}>
          <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: '50%', display: 'inline-block',
            backgroundColor: status === 'connected' ? '#2eae6e' : status === 'connecting' || status === 'reconnecting' || status === 'disconnecting' ? '#e9a23b' : '#d45b5b' }} />
          {status === 'connected' ? 'Connected' : status === 'connecting' ? 'Connecting…' : status === 'reconnecting' ? 'Reconnecting…' :
            status === 'disconnecting' ? 'Disconnecting…' : status === 'error' ? 'Unavailable' : 'Disconnected'}
          {status === 'connected' ? ` · ${verifiedRole ?? 'participant'} · ${clock.running ? 'Running' : 'Paused'}` : ''}
        </span>
        {hostMode === 'cloud' && status !== 'disconnected' && <span style={{ fontSize: 12 }}>Room: {sessionId}</span>}
        <button type="button" aria-expanded={previewExpanded} aria-controls="anaesth-session-v2-controls"
          onClick={() => setPreviewExpanded(current => !current)}>
          {previewExpanded ? 'Collapse preview ▲' : 'Expand preview ▼'}
        </button>
      </div>
      {hostMode !== 'cloud' && <OfflineStatus canReload={status === 'disconnected' || status === 'error'} />}
      <div id="anaesth-session-v2-controls" hidden={!previewExpanded}>
      <section aria-label="v2 waveform diagnostics" style={{ border: '1px solid #768395', borderRadius: 6, padding: 8, marginTop: 8 }}>
        <strong>Waveform diagnostics (local, opt-in)</strong>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
          <label><input type="checkbox" checked={diagnosticsEnabled} onChange={toggleDiagnostics} /> Enable frame/snapshot logging</label>
          <label><input type="checkbox" checked={liveDiagnosticsPreview}
            onChange={event => toggleLiveDiagnosticsPreview(event.target.checked)} /> Live log preview (disable for isolation)</label>
          {!liveDiagnosticsPreview && <button type="button" onClick={refreshDiagnosticsPreview}>Refresh log view</button>}
          <label><input type="checkbox" checked={isolateSnapshotUiUpdates}
            disabled={status !== 'connected'}
            onChange={event => toggleSnapshotUiIsolation(event.target.checked)} /> Pause snapshot-driven UI updates (diagnostic isolation)</label>
          <button type="button" onClick={copyDiagnostics}>Copy diagnostics</button>
          <button type="button" onClick={exportDiagnostics}>Export diagnostics</button>
          <button type="button" onClick={() => {
            clearWaveformDiagnostics()
            setDiagnosticsEntries([])
            setDiagnosticsMessage('Diagnostic history cleared.')
          }}>Clear logs</button>
        </div>
        <p style={{ fontSize: 11, margin: '6px 0' }}>
          Capture frame gaps over 40 ms, costly redraws over 8 ms, and snapshot timing. Up to 300 entries in memory; nothing sent to Cloudflare. Disabling the live preview stops only its 800 ms React UI refresh; recording and export continue.
          Snapshot isolation leaves Cloudflare running but freezes the v2 preview and monitor numerical/alarm updates while selected; use it only for a short diagnostic comparison.
          PR number identifies the diagnostic feature, not necessarily the latest deployment commit.
        </p>
        <div role="status" style={{ fontSize: 11 }}>{diagnosticsMessage} · {diagnosticsEnabled ? 'Capture active' : 'Capture off'} · {diagnosticsEntries.length} latest shown</div>
        {diagnosticsEntries.length > 0 && <pre style={{ maxHeight: 170, overflow: 'auto', fontSize: 10, whiteSpace: 'pre-wrap' }}>{
          diagnosticsEntries.map(entry => `${entry.timestamp} ${entry.event} ${JSON.stringify(entry.details)}`).join('\n')
        }</pre>}
      </section>
      <p style={{ fontSize: 12, margin: '6px 0' }}>Uses checkpointed Anaesth ActionEffects and simplified end-tidal sevo uptake; effective anaesthetic depth combines volatile and IV hypnotic effects. The model is educational, not a complete clinical physiology engine. Drug onset follows the authoritative clock when resumed (Relaxant default onset: 120 simulated seconds). Pause/resume and speed are instructor-only. Do not use for clinical care or assessed simulation.</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {!cloudEntry && <label>Session host <select value={hostMode} disabled={status !== 'disconnected' && status !== 'error'} onChange={event => setHostMode(event.target.value as 'cloud' | 'local' | 'peer')}>
          <option value="peer">Local network — candidate</option><option value="cloud">Cloud</option><option value="local">Local — instructor (experimental)</option>
        </select></label>}
        {hostMode === 'local' && <span>Built-in pilot drugs. After reload, your last Local session ID is selected. Press Connect to restore it paused. Allow 15 seconds after closing the previous tab.</span>}
        {hostMode !== 'cloud' && <div style={{ width: '100%' }}>
          <p>Connect the local instructor, then create a candidate link and open it on the candidate device. On that device press Connect. Pairing needs internet; the connected simulation runs directly over the local network. Links expire after 5 minutes and support one candidate.</p>
          {hostMode === 'local' && <>
            <button disabled={status !== 'connected' || pairingBusy} onClick={async () => {
              setPairingBusy(true); setCandidateLink('')
              try { setCandidateLink(await (socketRef.current as ReturnType<typeof createLocalSessionTransport>).createInvitation!(setPairingStatus)); setPairingStatus('Share the candidate link; waiting for candidate…') }
              catch (error) { setPairingStatus(String(error)) } finally { setPairingBusy(false) }
            }}>Create candidate link (internet required)</button>
            {candidateLink && <><input aria-label="Candidate link" readOnly value={candidateLink} onFocus={e => e.target.select()} style={{ width: '100%' }} />
              <button onClick={() => { void navigator.clipboard.writeText(candidateLink).then(() => setPairingStatus('Link copied'), () => setPairingStatus('Select and copy the link above')) }}>Copy candidate link</button></>}
          </>}
          <p><strong>Reconnecting offline:</strong> a candidate link cannot be reused without internet. Keep both devices on the same Wi-Fi. Instructor creates a new manual offer; candidate pastes it below and presses Connect; candidate returns the generated answer; instructor pastes it below and presses Accept manual answer.</p>
          {hostMode === 'peer' && pairingInput.includes('#local-pair=') && <button disabled={status === 'connected' || status === 'connecting'} onClick={() => {
            setPairingInput(''); setPairingOutput('')
            if (location.hash.startsWith('#local-pair=')) history.replaceState(history.state, '', location.pathname + location.search)
            setPairingStatus('Paste a fresh manual offer from the instructor, then press Connect. Return the generated answer to the instructor.')
          }}>Use manual pairing (no internet)</button>}
          <textarea aria-label="Received pairing text" placeholder="Paste candidate link or manual offer/answer" value={pairingInput} onChange={e => setPairingInput(e.target.value)} style={{ width: '100%' }} />
          {hostMode === 'local' && <>
            <button disabled={status !== 'connected' || pairingBusy} onClick={async () => {
              setPairingBusy(true); setPairingOutput('')
              try { const channel = socketRef.current as ReturnType<typeof createLocalSessionTransport>; setPairingOutput(await channel.createOffer!(setPairingStatus)) }
              catch (error) { setPairingStatus(String(error)) } finally { setPairingBusy(false) }
            }}>Create manual offer (no internet)</button>
            <button disabled={status !== 'connected' || pairingBusy || !pairingInput} onClick={async () => {
              try { await (socketRef.current as ReturnType<typeof createLocalSessionTransport>).acceptAnswer!(pairingInput); setPairingStatus('Answer accepted; connecting…') }
              catch (error) { setPairingStatus(String(error)) }
            }}>Accept manual answer</button>
          </>}
          <textarea aria-label="Generated pairing text" readOnly value={pairingOutput} placeholder="Generated offer or answer appears here; select and copy it" style={{ width: '100%' }} />
          {pairingOutput && <button onClick={() => { void navigator.clipboard.writeText(pairingOutput).then(() => setPairingStatus('Pairing text copied'), () => setPairingStatus('Select and copy the complete generated text above')) }}>Copy generated pairing text</button>}
          <div role="status">{pairingBusy ? 'Gathering connection details…' : pairingStatus}</div>
        </div>}
        {cloudEntry ? <span>Cloud candidate</span> : <>
          <label>Session <input aria-label="v2 session ID" value={sessionId}
            onChange={event => setSessionId(event.target.value)} disabled={status !== 'disconnected' && status !== 'error'} /></label>
          {hostMode === 'cloud' && <label>Experimental access secret <input type="password" autoComplete="off" aria-label="v2 test access secret"
            value={secret} onChange={event => setSecret(event.target.value)} disabled={status !== 'disconnected' && status !== 'error'} /></label>}
        </>}
        {status === 'connected' || status === 'connecting' || status === 'reconnecting'
          ? <button type="button" onClick={disconnect}>Disconnect</button>
          : <button type="button" onClick={() => connect()} disabled={hostMode === 'cloud' && !(cloudEntry?.token || secret)}>{status === 'error' ? 'Retry' : 'Connect'}</button>}
      </div>
      <p role="status" style={{ fontSize: 12 }}>{message}</p>
      {hostMode === 'cloud' && status === 'connected' && verifiedRole === 'instructor' && <div>
        <button type="button" disabled={invitePending} onClick={() => {
          if (cloudLink && !window.confirm('Replace this link and disconnect the current candidate?')) return
          if (socketRef.current?.readyState !== WebSocket.OPEN) return
          setInvitePending(true)
          socketRef.current.send(JSON.stringify({ protocol: 2, type: 'candidate.invite', requestId: 'invite-' + ++sequenceRef.current }))
        }}>{cloudLink ? 'Replace candidate link' : 'Create candidate link'}</button>
        {cloudLink && <>
          <p>One candidate · valid for 12 hours. A new link replaces the previous one.</p>
          <QRCodeSVG value={cloudLink} size={220} marginSize={4} title="Scan to join as candidate" />
          <input aria-label="Cloud candidate link" readOnly value={cloudLink} onFocus={e => e.target.select()} style={{ width: '100%' }} />
          <button type="button" onClick={async () => {
            try { await navigator.clipboard.writeText(cloudLink); setMessage('Candidate link copied.') }
            catch { setMessage('Select and copy the link above.') }
          }}>Copy candidate link</button>
        </>}
      </div>}
      {snapshot && status === 'connected' && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <span>Epoch {snapshot.session.epoch} · Rev {snapshot.session.revision}</span>
        <span>Role: {verifiedRole ?? 'unknown'}</span>
        <span>HR (modelled) {typeof patient?.heartRate === 'number' ? Math.round(patient.heartRate) : '—'} bpm</span>
        <span>HR target {runtime?.patient?.heartRate ?? '—'} bpm</span>
        <span>HR low alarm threshold {runtime?.alarmRuntime?.limits?.heartRateLow ?? '—'} bpm</span>
        <span>FiSevo {patient?.anaestheticGases?.fiSevoPercent ?? '—'}%</span>
        <span>EtSevo (v2) {runtime?.gasRuntime?.etSevoPercent?.toFixed(2) ?? 'Not recorded in this older session'}{runtime?.gasRuntime ? '%' : ''}</span>
        <span>EtSevo MAC {typeof runtime?.gasRuntime?.etSevoPercent === 'number' ? (runtime.gasRuntime.etSevoPercent / 2).toFixed(2) : '—'} (approx.)</span>
        <span>Simulated time {actionRuntime?.simulationTime ?? 0}s</span>
        <span>Clock: {clock.running ? 'Running' : 'Paused'} · {clock.speed}×</span>
        <span>Depth {patient?.anaestheticPhysiology?.depthOfAnaesthesia ?? '—'}</span>
        <span>SpO₂ (v2 model) {runtime?.respiratoryRuntime?.spo2Percent?.toFixed(1) ?? '—'}%</span>
        <span>EtCO₂ (v2 model) {runtime?.respiratoryRuntime?.estimatedEtCo2MmHg?.toFixed(1) ?? '—'} mmHg</span>
        <span>Effective RR (v2) {runtime?.respiratoryRuntime?.respiratoryRate?.toFixed(1) ?? '—'}/min</span>
        <span>Ppeak (v2 model) {runtime?.respiratoryRuntime?.peakAirwayPressureCmH2O?.toFixed(1) ?? '—'} cmH₂O</span>
        <span>Airway resistance {runtime?.respiratoryRuntime?.expiratoryResistanceCmH2OLs?.toFixed(1) ?? '—'} cmH₂O·s/L</span>
        <span>Active eligible alarms {runtime?.alarmRuntime?.evaluations?.filter(item => item.active && item.eligible).length ?? 0}</span>
        <span>Bronchospasm effective {runtime?.bronchospasmRuntime?.effectiveSeverityPercent?.toFixed(0) ?? '0'}%</span>
        {verifiedRole === 'instructor' && <>
          <label>Bronchospasm severity {bronchospasmSeverity}%
            <input type="range" min={0} max={100} step={5} value={bronchospasmSeverity}
              aria-label="Bronchospasm severity percent" onChange={event => setBronchospasmSeverity(Number(event.target.value))}/>
          </label>
          <span style={{ fontSize: 12 }}>Live severity</span>

        </>}
        {verifiedRole === 'instructor' && runtime?.alarmRuntime && <>
          {(['invasiveBloodPressure', 'capnography', 'bis', 'temperature'] as const).map(parameter =>
            <label key={parameter} style={{fontSize:12}}>
              <input type="checkbox" checked={Boolean(runtime.display?.[parameter])}
                onChange={event => command('alarm.display.set', { parameter, enabled: event.target.checked })}/>
              {parameter}
            </label>)}
        </>}
        <span>BIS (modelled) {runtime?.monitorRuntime?.bisValue == null ? '—' : Math.round(runtime.monitorRuntime.bisValue)}</span>
        <span>TOF (last measurement) {runtime?.monitorRuntime?.tofReading ? `${runtime.monitorRuntime.tofReading.count}/4 · ratio ${runtime.monitorRuntime.tofReading.ratio.toFixed(2)}` : '—'}</span>
        <button type="button" onClick={() => command('monitor.tof.measure', {})}>Measure TOF</button>
        <span>Spontaneous RR {patient?.respiratory?.spontaneousRespiratoryRate?.toFixed(1) ?? '—'}/min</span>
        {verifiedRole === 'instructor' && <>
          <label>Target HR <input type="number" min={0} max={240} value={newHeartRate}
            aria-label="v2 target HR" onChange={event => setNewHeartRate(Number(event.target.value))} /></label>
          <label>HR transition <select aria-label="v2 HR transition duration" value={heartRateTransitionSeconds}
            onChange={event => onHeartRateTransitionSecondsChange(Number(event.target.value))}>
            {[0, 5, 10, 30, 60].map(seconds =>
              <option key={seconds} value={seconds}>{seconds === 0 ? 'Immediate' : `${seconds} seconds`}</option>)}
          </select></label>
          <button type="button" disabled={status !== 'connected' || !Number.isFinite(newHeartRate) ||
            newHeartRate < 0 || newHeartRate > 240}
            onClick={() => command('patient.parameter.set', {
              path: 'heartRate', value: newHeartRate, transitionSeconds: heartRateTransitionSeconds,
            })}>Set HR (instructor)</button>
        </>}
        <label>FiSevo to set <input type="number" min={0} max={8} step={0.1} value={newFiSevo}
          onChange={event => setNewFiSevo(Number(event.target.value))} /></label>
        <button type="button" disabled={status !== 'connected' || !Number.isFinite(newFiSevo) || newFiSevo < 0 || newFiSevo > 8} onClick={() => command('anaesth.gas.set', { fiSevoPercent: newFiSevo })}>Set FiSevo</button>
        {actionLibrary && <>
          <span>Session catalogue: {actionLibrary.source} (v{actionLibrary.version})</span>
          <label>Action <select aria-label="Session v2 action" value={actionLibrary.actions.some(item => item.id === selectedAction) ? selectedAction : (actionLibrary.actions[0]?.id ?? '')}
            onChange={event => setSelectedAction(event.target.value)}>
            {actionLibrary.actions.map(item => <option key={item.id} value={item.id}>{item.name} · {item.kind}</option>)}
          </select></label>
          <button type="button" onClick={() => command('action.invoke', { actionId: actionLibrary.actions.some(item => item.id === selectedAction) ? selectedAction : actionLibrary.actions[0]?.id })}
            disabled={!actionLibrary.actions.length}>Invoke selected action (experimental)</button>
        </>}
        {verifiedRole === 'instructor' && <>
          <button type="button" onClick={() => controlClock(!clock.running)}>
            {clock.running ? 'Pause' : 'Resume'}
          </button>
          <label>Simulation speed <select aria-label="Simulation clock speed" value={clock.speed}
            onChange={event => controlClock(clock.running, Number(event.target.value))}>
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={4}>4×</option>
          </select></label>
          <button type="button" disabled={clock.running} onClick={() => command('tick', { deltaMs: 1000 })}>Step +1s</button>
          <button type="button" disabled={clock.running} onClick={() => {
            for (let i = 0; i < 10; i++) command('tick', { deltaMs: 1000 })
          }}>Step +10s</button>
        </>}
        <span>Active effects {actionRuntime?.activeEffects?.length ?? 0}</span>
        <span>Neuromuscular block (v2 model): {runtime?.effectIndicators?.neuromuscularBlockPercent ?? '—'}%</span>
        {relaxantEffect && <span>Relaxant onset: {Math.round(relaxantElapsedSeconds ?? 0)} / {relaxantEffect.effect.onsetSeconds}s simulated; the running clock advances its effect.</span>}
        {verifiedRole === 'instructor' && <>
          <button type="button" onClick={resetPatient} disabled={resetPending}>
            {resetPending ? 'Resetting…' : 'Reset Patient'}
          </button>
          <button type="button" onClick={newSession} disabled={resetPending}>New Session</button>
        </>}
      </div>}
      </div>
    </section>
  )
}
