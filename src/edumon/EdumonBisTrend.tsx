import { useContext, useEffect, useRef, useState, type RefObject } from 'react'
import { LinkedWaveformFreeze, useWaveformFrame } from './linkedWaveforms'
import { createPortal } from 'react-dom'
import { LOPPJUSIM_SIMULATION_RESET_EVENT } from '../core/platformEvents'
import { useLocalCheckpoint } from '../core/useLocalCheckpoint'
import { effectiveAnaestheticDepth } from './anaestheticPhysiology'
import { getActionRuntimeSimulationTime } from '../edusim/actions/ActionRuntime'
import type { SimulationActions } from '../session-management/useAnaesthConnection'
import { BIS_JITTER, BIS_SAMPLE_INTERVAL_SECONDS, recoverBis, validBisSample, type BisSource, type BisSample } from './bisRecovery'
import { advanceBisIndex } from './sharedAnaestheticMeasurements.mjs'
import type { MonitorPatientState } from './types'
import { EDUMON_MONITOR_DISPLAY_ACTION_IDS, useMonitorDisplayEnabled } from './monitorDisplayActions'
import './edumon-bis.css'

type BisPoint = {
  time: number
  value: number
}

interface EdumonBisTrendProps {
  source: BisSource
  simulation?: SimulationActions
  patientState: MonitorPatientState
  /** Present only in v2; disables independent local BIS model. */
  v2BisState?: { value: number | null; simulationTime: number | null }
}

const BIS_WINDOW_SECONDS = 60

// Responsive/session shells can transiently mount more than one controller tree.
// BIS is a single physical monitor capability, so exactly one mounted surface
// may own its waveform/value portals at a time. Ownership transfers cleanly if
// the current owner unmounts.
let bisSurfaceOwner: symbol | null = null
const bisSurfaceOwnerListeners = new Set<() => void>()

function notifyBisSurfaceOwnerListeners(): void {
  for (const listener of bisSurfaceOwnerListeners) listener()
}

function claimBisSurface(owner: symbol): boolean {
  if (bisSurfaceOwner == null) bisSurfaceOwner = owner
  return bisSurfaceOwner === owner
}

function releaseBisSurface(owner: symbol): void {
  if (bisSurfaceOwner !== owner) return
  bisSurfaceOwner = null
  notifyBisSurfaceOwnerListeners()
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

function findVisibleHost(selector: string): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector))
  return candidates.find((candidate) => candidate.isConnected && candidate.getClientRects().length > 0)
    ?? candidates.find((candidate) => candidate.isConnected)
    ?? null
}

function simulationIsPaused(linked: boolean): boolean {
  const pauseButton = findVisibleHost('.top-simulation-pause')
  const paused = pauseButton?.classList.contains('paused') ?? false
  return paused || (!linked && Boolean(findVisibleHost('.edumon-freeze-indicator')))
}

function BisTrendCanvas({ points }: { points: BisPoint[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return

    const rect = canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.round(rect.width * ratio))
    canvas.height = Math.max(1, Math.round(rect.height * ratio))
    context.setTransform(ratio, 0, 0, ratio, 0, 0)

    const width = rect.width
    const height = rect.height
    context.clearRect(0, 0, width, height)

    context.strokeStyle = 'rgba(255,255,255,0.055)'
    context.lineWidth = 1
    for (let column = 1; column < 6; column += 1) {
      const x = (width * column) / 6
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke()
    }
    for (const value of [20, 40, 60, 80]) {
      const y = height - (value / 100) * height
      context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke()
    }

    if (points.length < 2) return
    const latestTime = points[points.length - 1].time
    const earliestTime = latestTime - BIS_WINDOW_SECONDS
    const visible = points.filter((point) => point.time >= earliestTime)
    if (visible.length < 2) return

    context.strokeStyle = getComputedStyle(canvas).color
    context.lineWidth = 2.1
    context.lineJoin = 'round'
    context.lineCap = 'round'
    context.beginPath()
    visible.forEach((point, index) => {
      const x = clamp((point.time - earliestTime) / BIS_WINDOW_SECONDS, 0, 1) * width
      const y = height - clamp(point.value / 100, 0, 1) * height
      if (index === 0) context.moveTo(x, y)
      else context.lineTo(x, y)
    })
    context.stroke()
  }, [points])

  return <canvas ref={canvasRef} aria-label="BIS trend over time" />
}

// Load once per run, before mounting the numerical model. A temporary loss of
// the link must not remount an already verified surface or rewind its state.
export function EdumonBisTrend(props: EdumonBisTrendProps) {
  const { simulation, source, v2BisState } = props
  const local = !simulation && v2BisState === undefined
  const key = local ? source.localKey : null
  const latest = useRef<BisSample | null>(null)
  const [saved, setSaved] = useState<BisSample>()
  const [checked, setChecked] = useState(false)
  const [verified, setVerified] = useState(false)
  const ready = simulation?.ready && !!simulation.localMonitor && !!simulation.actions
  useLocalCheckpoint(key, () => latest.current, sample => {
    if (source.recover && validBisSample(sample)) setSaved(sample)
  })
  useEffect(() => { if (key) setChecked(true) }, [key])
  useEffect(() => { if (ready) setVerified(true) }, [ready])
  if (simulation && !verified && !ready) return null
  if (key && !checked) return null
  return <BisSurface {...props} latest={latest} saved={saved} />
}

function BisSurface({ simulation, patientState, source, v2BisState, latest, saved }: EdumonBisTrendProps & {
  latest: RefObject<BisSample | null>
  saved?: BisSample
}) {
  const linked = useContext(LinkedWaveformFreeze) !== null
  const localMonitor = simulation?.localMonitor
  const publishIndex = simulation?.role === 'instructor' ? simulation.actions?.saveBis : undefined
  const ownerRef = useRef(Symbol('edumon-bis-surface'))
  const [initial] = useState(() => {
    const time = source.time
    const depth = effectiveAnaestheticDepth(patientState, getActionRuntimeSimulationTime())
    return recoverBis(time, depth, saved ?? localMonitor?.initialBis, simulation?.actions?.bisSample,
      simulation?.actions?.bisIndex)
  })
  const currentBisRef = useRef(initial.index)
  const previousTime = useRef(source.time)
  const displayedRef = useRef(initial.displayed)
  const simulationTimeRef = useRef(0)
  const sampleAccumulatorRef = useRef(initial.phase)
  const jitterTargetRef = useRef(initial.jitter)
  const [bisResetEpoch, setBisResetEpoch] = useState(0)
  const [ownsSurface, setOwnsSurface] = useState(false)
  const [waveformHost, setWaveformHost] = useState<HTMLElement | null>(null)
  const [measurementHost, setMeasurementHost] = useState<HTMLElement | null>(null)
  const [bis, setBis] = useState(initial.displayed)
  const [points, setPoints] = useState<BisPoint[]>([{ time: 0, value: initial.displayed }])
  const visiblePoints = useWaveformFrame(points)
  const bisEnabled = useMonitorDisplayEnabled(EDUMON_MONITOR_DISPLAY_ACTION_IDS.bis)

  // The session checkpoint supplies the value and time. Keep only bounded
  // presentation history in this browser; a reconnect must never restart
  // a competing local BIS process or imply an authoritative historical trace.
  useEffect(() => {
    if (v2BisState === undefined) return
    const time = v2BisState.simulationTime
    const value = v2BisState.value
    if (time == null || value == null) { setPoints([]); return }
    setBis(Math.round(value))
    setPoints(current => {
      if (!current.length || time < current[current.length - 1].time) return [{ time, value }]
      if (time === current[current.length - 1].time) return current
      return [...current.filter(point => point.time >= time - BIS_WINDOW_SECONDS), { time, value }]
    })
  }, [v2BisState?.value, v2BisState?.simulationTime, v2BisState === undefined])

  useEffect(() => {
    const resetBisRuntime = () => {
      latest.current = null
      setBisResetEpoch((previous) => previous + 1)
      currentBisRef.current = 100
      displayedRef.current = 100
      simulationTimeRef.current = 0
      sampleAccumulatorRef.current = 0
      jitterTargetRef.current = 0
      setBis(100)
      setPoints([{ time: 0, value: 100 }])
    }
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, resetBisRuntime)
    return () => window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, resetBisRuntime)
  }, [latest])

  useEffect(() => {
    const owner = ownerRef.current
    const syncOwnership = () => setOwnsSurface(claimBisSurface(owner))
    bisSurfaceOwnerListeners.add(syncOwnership)
    syncOwnership()
    return () => {
      bisSurfaceOwnerListeners.delete(syncOwnership)
      releaseBisSurface(owner)
    }
  }, [])

  useEffect(() => {
    if (!ownsSurface) {
      setWaveformHost(null)
      setMeasurementHost(null)
      return
    }
    const findHosts = () => {
      setWaveformHost(findVisibleHost('.edumon-waveform-area'))
      setMeasurementHost(findVisibleHost('.edumon-measurements'))
    }
    findHosts()
    const observer = new MutationObserver(findHosts)
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('resize', findHosts)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', findHosts)
    }
  }, [ownsSurface])

  useEffect(() => {
    if (!ownsSurface || !bisEnabled || !waveformHost || !measurementHost) return
    waveformHost.classList.add('edumon-has-bis')
    measurementHost.classList.add('edumon-has-bis')
    return () => {
      waveformHost.classList.remove('edumon-has-bis')
      measurementHost.classList.remove('edumon-has-bis')
    }
  }, [ownsSurface, bisEnabled, waveformHost, measurementHost])

  const save = () => {
    const sample = latest.current
    if (sample) localMonitor?.saveBis(sample)
  }
  useEffect(() => {
    if (!ownsSurface || !localMonitor) return
    window.addEventListener('pagehide', save)
    return () => window.removeEventListener('pagehide', save)
  }, [ownsSurface, localMonitor, latest])

  // Consume the committed simulator clock, not a second RAF or wall time.
  // Restoring an absolute time is a new origin, not time spent under a drug.
  const shared = !!simulation
  const authority = simulation?.role === 'candidate' ? simulation.actions?.bisSample : undefined
  const live = v2BisState === undefined
  useEffect(() => {
    if (!ownsSurface || !live) return
    const now = source.time
    const dt = now - previousTime.current
    previousTime.current = now
    // A reconnect can momentarily expose an older clock than the last
    // sample. Never re-label a newer sample with that older timestamp.
    const last = latest.current ?? initial
    const newer = validBisSample(authority) && authority.time > last.time
    if (newer) {
      currentBisRef.current = authority.index
      displayedRef.current = authority.displayed
      sampleAccumulatorRef.current = authority.phase
      jitterTargetRef.current = authority.jitter
      simulationTimeRef.current = 0
      setBis(authority.displayed)
      setPoints([{ time: 0, value: authority.displayed }])
    } else if (dt > 0 && (!shared || now > last.time) && !simulationIsPaused(linked)) {
      simulationTimeRef.current += dt
      sampleAccumulatorRef.current += dt
      const depth = effectiveAnaestheticDepth(patientState, getActionRuntimeSimulationTime())
      const awake = depth === 5

      if (awake) {
        currentBisRef.current = 100
        jitterTargetRef.current = 0
      } else {
        currentBisRef.current = advanceBisIndex(currentBisRef.current, depth, dt)
      }
      if (sampleAccumulatorRef.current >= BIS_SAMPLE_INTERVAL_SECONDS) {
        sampleAccumulatorRef.current = 0
        if (!awake) jitterTargetRef.current = (Math.random() * 2 - 1) * BIS_JITTER
        const displayed = awake ? 100 : Math.round(clamp(currentBisRef.current + jitterTargetRef.current, 0, 100))
        displayedRef.current = displayed
        setBis(displayed)
        const nextPoint = { time: simulationTimeRef.current, value: displayed }
        setPoints((current) => {
          const cutoff = simulationTimeRef.current - BIS_WINDOW_SECONDS - 5
          const retained = current.filter((point) => point.time >= cutoff)
          return [...retained, nextPoint]
        })
      }
    }
    const sample = {
      index: currentBisRef.current, displayed: displayedRef.current, time: shared ? Math.max(now, last.time, newer ? authority.time : 0) : now,
      phase: sampleAccumulatorRef.current, jitter: jitterTargetRef.current,
    }
    latest.current = sample
    publishIndex?.(sample)
    if (!sample.phase || !dt || newer) save()
  }, [ownsSurface, live, source.time, linked, localMonitor, publishIndex, latest, authority, initial, shared])

  const trace = (!simulation || localMonitor) && ownsSurface && bisEnabled && waveformHost ? createPortal(
    <div className="edumon-trace edumon-trace-bis waveform-card">
      <div className="edumon-trace-label waveform-label"><strong>BIS</strong><span>trend · 60 s</span></div>
      <BisTrendCanvas key={bisResetEpoch} points={visiblePoints} />
      <div className="waveform-scale" aria-hidden="true"><span>100</span><span>0</span></div>
    </div>,
    waveformHost,
  ) : null

  const measurement = (!simulation || localMonitor) && ownsSurface && bisEnabled && measurementHost ? createPortal(
    <div className="edumon-value-panel edumon-value-bis metric">
      <span className="edumon-value-label">BIS</span>
      <strong className="edumon-value-main">{v2BisState !== undefined ? (v2BisState.value == null ? '—' : Math.round(v2BisState.value)) : bis}</strong>
      <small className="edumon-value-unit">index</small>
    </div>,
    measurementHost,
  ) : null

  return <>{trace}{measurement}</>
}
