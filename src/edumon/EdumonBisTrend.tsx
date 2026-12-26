import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { LOPPJUSIM_SIMULATION_RESET_EVENT } from '../core/platformEvents'
import { getActionRuntimeSimulationTime } from '../edusim/actions/ActionRuntime'
import { effectiveAnaestheticDepth } from './anaestheticPhysiology'
import type { CandidateMonitor } from '../session-management/candidateMonitor'
import { advanceBisIndex, bisTargetForDepth } from './sharedAnaestheticMeasurements.mjs'
import type { MonitorPatientState } from './types'
import { EDUMON_MONITOR_DISPLAY_ACTION_IDS, useMonitorDisplayEnabled } from './monitorDisplayActions'
import './edumon-bis.css'

type BisPoint = {
  time: number
  value: number
}

interface EdumonBisTrendProps {
  /** Null while a candidate is waiting for its verified room generation. */
  candidateMonitor?: CandidateMonitor | null
  patientState: MonitorPatientState
  /** Present only in v2; disables independent local BIS model. */
  v2BisState?: { value: number | null; simulationTime: number | null }
}

const BIS_WINDOW_SECONDS = 60
const BIS_SAMPLE_INTERVAL_SECONDS = 0.75
const BIS_JITTER = 7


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

function currentSimulationSpeed(): number {
  const select = findVisibleHost('.simulation-speed-control select') as HTMLSelectElement | null
  const value = Number(select?.value ?? 1)
  return Number.isFinite(value) ? value : 1
}

function simulationIsPausedOrFrozen(): boolean {
  const pauseButton = findVisibleHost('.top-simulation-pause')
  const paused = pauseButton?.classList.contains('paused') ?? false
  const frozen = Boolean(findVisibleHost('.edumon-freeze-indicator'))
  return paused || frozen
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

export function EdumonBisTrend({ candidateMonitor, patientState, v2BisState }: EdumonBisTrendProps) {
  const ownerRef = useRef(Symbol('edumon-bis-surface'))
  const patientRef = useRef(patientState)
  // A candidate mounts for the verified room generation, after the patient
  // snapshot and clinical checkpoint have been applied. Do not seed an
  // already anaesthetised patient with the standalone awake default.
  const [initial] = useState(() => {
    const saved = candidateMonitor?.initialBis
    if (saved) return saved
    const index = candidateMonitor
      ? bisTargetForDepth(effectiveAnaestheticDepth(patientState, getActionRuntimeSimulationTime()))
      : 100
    return { index, displayed: Math.round(index) }
  })
  const currentBisRef = useRef(initial.index)
  const recoveringRef = useRef(Boolean(candidateMonitor?.initialBis && initial.index < 100))
  const simulationTimeRef = useRef(0)
  const sampleAccumulatorRef = useRef(0)
  const jitterTargetRef = useRef(0)
  const [ownsSurface, setOwnsSurface] = useState(false)
  const [waveformHost, setWaveformHost] = useState<HTMLElement | null>(null)
  const [measurementHost, setMeasurementHost] = useState<HTMLElement | null>(null)
  const [bis, setBis] = useState(initial.displayed)
  const [points, setPoints] = useState<BisPoint[]>([{ time: 0, value: initial.displayed }])
  const bisEnabled = useMonitorDisplayEnabled(EDUMON_MONITOR_DISPLAY_ACTION_IDS.bis)

  patientRef.current = patientState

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
      recoveringRef.current = false
      currentBisRef.current = 100
      simulationTimeRef.current = 0
      sampleAccumulatorRef.current = 0
      jitterTargetRef.current = 0
      setBis(100)
      setPoints([{ time: 0, value: 100 }])
    }
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, resetBisRuntime)
    return () => window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, resetBisRuntime)
  }, [])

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

  useEffect(() => {
    if (!ownsSurface || v2BisState !== undefined) return
    if (candidateMonitor === null) return
    let frame = 0
    let previous = performance.now()
    const tick = (now: number) => {
      const wallDt = clamp((now - previous) / 1000, 0, 0.1)
      previous = now

      if (!simulationIsPausedOrFrozen()) {
        const dt = wallDt * currentSimulationSpeed()
        simulationTimeRef.current += dt
        sampleAccumulatorRef.current += dt

        const depth = effectiveAnaestheticDepth(patientRef.current, getActionRuntimeSimulationTime())
        const awake = depth === 5

        // A provisional awake frame during recovery must not overwrite the
        // saved index. Resume immediately for a non-awake depth, or confirm
        // awake at the first normal sample. Never hold a later live change.
        if (recoveringRef.current && awake && sampleAccumulatorRef.current < BIS_SAMPLE_INTERVAL_SECONDS) {
          frame = requestAnimationFrame(tick)
          return
        }
        recoveringRef.current = false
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
          setBis(displayed)
          candidateMonitor?.saveBis(currentBisRef.current, displayed)
          const nextPoint = { time: simulationTimeRef.current, value: displayed }
          setPoints((current) => {
            const cutoff = simulationTimeRef.current - BIS_WINDOW_SECONDS - 5
            const retained = current.filter((point) => point.time >= cutoff)
            return [...retained, nextPoint]
          })
        }
      }

      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [ownsSurface, v2BisState !== undefined, candidateMonitor])

  const trace = candidateMonitor !== null && ownsSurface && bisEnabled && waveformHost ? createPortal(
    <div className="edumon-trace edumon-trace-bis waveform-card">
      <div className="edumon-trace-label waveform-label"><strong>BIS</strong><span>trend · 60 s</span></div>
      <BisTrendCanvas points={points} />
      <div className="waveform-scale" aria-hidden="true"><span>100</span><span>0</span></div>
    </div>,
    waveformHost,
  ) : null

  const measurement = candidateMonitor !== null && ownsSurface && bisEnabled && measurementHost ? createPortal(
    <div className="edumon-value-panel edumon-value-bis metric">
      <span className="edumon-value-label">BIS</span>
      <strong className="edumon-value-main">{v2BisState !== undefined ? (v2BisState.value == null ? '—' : Math.round(v2BisState.value)) : bis}</strong>
      <small className="edumon-value-unit">index</small>
    </div>,
    measurementHost,
  ) : null

  return <>{trace}{measurement}</>
}
