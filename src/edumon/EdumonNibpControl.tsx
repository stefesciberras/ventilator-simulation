import { usePausedActions } from '../teaching/pausedActions'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { recordSessionLogEvent } from '../teaching/session/sessionLog'
import { clearNibpMeasurementForAlarms, recordNibpMeasurementForAlarms } from './alarmSources'
import type { LinkedNibp, NibpCommand, NibpInterval, NibpSample } from '../session-management/nibp'
import type { MonitorPatientState } from './types'
import { measurementsFor } from './monitorEngine'
import './edumon-nibp.css'

type NibpPhase = 'idle' | 'inflating' | 'deflating'

const INFLATE_MS = 2200
const DEFLATE_MS = 5800
const LONG_PRESS_MS = 650
const INTERVAL_MS: Record<Exclude<NibpInterval, 'off'>, number> = {
  '2m': 2 * 60_000,
  '3m': 3 * 60_000,
  '5m': 5 * 60_000,
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function pseudoRandom(index: number, salt: number) {
  const raw = Math.sin((index + 1) * 12.9898 + salt) * 43758.5453
  return raw - Math.floor(raw)
}

export function deriveNibpReading(patientState: MonitorPatientState, cycleIndex: number): NibpSample {
  const measured = measurementsFor(patientState)
  const invasiveSystolic = measured.systolicPressure ?? Math.round(patientState.systolicPressure)
  const invasiveDiastolic = measured.diastolicPressure ?? Math.round(patientState.diastolicPressure)
  const invasiveMean = measured.meanPressure ?? Math.round(invasiveDiastolic + (invasiveSystolic - invasiveDiastolic) / 3)

  const systolicFactor = 1 + (pseudoRandom(cycleIndex, 17.3) * 2 - 1) * 0.08
  const targetMeanFactor = 1 + (pseudoRandom(cycleIndex, 41.7) * 2 - 1) * 0.025
  const systolic = Math.round(clamp(invasiveSystolic * systolicFactor, invasiveSystolic * 0.9, invasiveSystolic * 1.1))
  const targetMean = invasiveMean * targetMeanFactor
  const derivedDiastolic = (3 * targetMean - systolic) / 2
  const diastolic = Math.round(clamp(
    derivedDiastolic,
    Math.max(20, invasiveDiastolic * 0.9),
    Math.min(systolic - 5, invasiveDiastolic * 1.1),
  ))
  const mean = Math.round(diastolic + (systolic - diastolic) / 3)

  return { systolic, diastolic, mean }
}

function cuffAt(peak: number, elapsed: number): { phase: NibpPhase; pressure: number } {
  if (elapsed <= INFLATE_MS) return { phase: 'inflating', pressure: Math.round(peak * elapsed / INFLATE_MS) }
  const fraction = clamp((elapsed - INFLATE_MS) / DEFLATE_MS, 0, 1)
  return { phase: 'deflating', pressure: Math.round(peak - (peak - 35) * fraction) }
}

function logMeasurement(target: NibpSample, interval: NibpInterval) {
  void recordSessionLogEvent({
    category: 'device',
    eventType: 'nibp.measured',
    label: `NIBP measured — ${target.systolic}/${target.diastolic}`,
    details: { systolic: target.systolic, diastolic: target.diastolic, mean: target.mean, interval },
  }).catch(() => undefined)
}

function playNibpStartSound(audioContextRef: React.MutableRefObject<AudioContext | null>) {
  if (typeof window === 'undefined') return
  const AudioContextCtor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioContextCtor) return

  const context = audioContextRef.current ?? new AudioContextCtor()
  audioContextRef.current = context
  void context.resume()
  const now = context.currentTime

  const beep = context.createOscillator()
  const beepGain = context.createGain()
  beep.type = 'sine'
  beep.frequency.setValueAtTime(880, now)
  beepGain.gain.setValueAtTime(0.0001, now)
  beepGain.gain.exponentialRampToValueAtTime(0.14, now + 0.01)
  beepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11)
  beep.connect(beepGain).connect(context.destination)
  beep.start(now)
  beep.stop(now + 0.12)

  const pump = context.createOscillator()
  const pumpGain = context.createGain()
  const pumpFilter = context.createBiquadFilter()
  pump.type = 'sawtooth'
  pump.frequency.setValueAtTime(54, now + 0.14)
  pump.frequency.linearRampToValueAtTime(67, now + 2.1)
  pumpFilter.type = 'lowpass'
  pumpFilter.frequency.value = 260
  pumpGain.gain.setValueAtTime(0.0001, now + 0.13)
  pumpGain.gain.linearRampToValueAtTime(0.055, now + 0.22)
  for (let pulse = 0; pulse < 9; pulse += 1) {
    const t = now + 0.25 + pulse * 0.21
    pumpGain.gain.setValueAtTime(0.025, t)
    pumpGain.gain.linearRampToValueAtTime(0.065, t + 0.08)
    pumpGain.gain.linearRampToValueAtTime(0.03, t + 0.18)
  }
  pumpGain.gain.linearRampToValueAtTime(0.0001, now + 2.18)
  pump.connect(pumpFilter).connect(pumpGain).connect(context.destination)
  pump.start(now + 0.14)
  pump.stop(now + 2.2)
}

export function EdumonNibpControl({ patientState, linked, timeMs, v2Reading, onV2Measure }: {
  timeMs: number
  linked?: LinkedNibp
  patientState: MonitorPatientState
  v2Reading?: { systolic: number; diastolic: number; mean: number; measuredAtSimulationTime: number } | null
  onV2Measure?: () => void
}) {
  const pause = usePausedActions()
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [open, setOpen] = useState(false)
  const [localPhase, setPhase] = useState<NibpPhase>('idle')
  const [localPressure, setCuffPressure] = useState(0)
  const [reading, setReading] = useState<NibpSample | null>(null)
  const [localNextAt, setLocalNextAt] = useState<number>()
  const [localInterval, setIntervalMode] = useState<NibpInterval>('off')
  const intervalRef = useRef<NibpInterval>('off')
  const patientRef = useRef(patientState)
  const onV2MeasureRef = useRef(onV2Measure)
  onV2MeasureRef.current = onV2Measure
  const cycleIndexRef = useRef(0)
  const timerRef = useRef<number | null>(null)
  const timeRef = useRef(timeMs)
  const nextAtRef = useRef(localNextAt)
  const longPressTimerRef = useRef<number | null>(null)
  const longPressTriggeredRef = useRef(false)
  const measuringRef = useRef(false)
  const audioContextRef = useRef<AudioContext | null>(null)
  const tileRef = useRef<HTMLDivElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)

  patientRef.current = patientState
  timeRef.current = timeMs
  nextAtRef.current = localNextAt

  useEffect(() => {
    const findHost = () => {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>('.simulation-console-footer .edumon-control-strip'))
      const visibleHost = candidates.find((candidate) => candidate.isConnected && candidate.getClientRects().length > 0)
        ?? candidates.find((candidate) => candidate.isConnected)
        ?? null
      setHost((current) => current === visibleHost ? current : visibleHost)
    }

    findHost()
    const observer = new MutationObserver(findHost)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] })
    window.addEventListener('resize', findHost)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', findHost)
    }
  }, [])

  useEffect(() => {
    if (!open) return
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (tileRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', dismissOutside)
    return () => document.removeEventListener('pointerdown', dismissOutside)
  }, [open])

  const clearTimers = useCallback(() => {
    if (timerRef.current != null) window.clearInterval(timerRef.current)
    timerRef.current = null
  }, [])

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current != null) window.clearTimeout(longPressTimerRef.current)
    longPressTimerRef.current = null
  }, [])

  const startMeasurement = useCallback(() => {
    if (measuringRef.current) return
    clearTimers()
    measuringRef.current = true
    setOpen(false)
    setPhase('inflating')
    setCuffPressure(0)
    playNibpStartSound(audioContextRef)

    const target = deriveNibpReading(patientRef.current, cycleIndexRef.current)
    cycleIndexRef.current += 1
    const peakPressure = clamp(Math.max(target.systolic + 45, 160), 160, 220)
    const startedAt = performance.now()

    timerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - startedAt
      if (elapsed <= INFLATE_MS + DEFLATE_MS) {
        const cuff = cuffAt(peakPressure, elapsed)
        setPhase(cuff.phase)
        setCuffPressure(cuff.pressure)
        return
      }

      clearTimers()
      measuringRef.current = false
      setPhase('idle')
      setCuffPressure(0)
      if (v2Reading === undefined) {
        setReading(target)
        recordNibpMeasurementForAlarms(target)
      } else onV2MeasureRef.current?.()
      const selected = intervalRef.current
      logMeasurement(target, selected)
      if (selected !== 'off' && nextAtRef.current === undefined) {
        setLocalNextAt(timeRef.current + INTERVAL_MS[selected])
      }
    }, 80)
  }, [clearTimers, v2Reading !== undefined])

  // Standalone uses the existing simulation clock. A manual cuff can
  // finish without moving the next automatic deadline.
  useEffect(() => {
    if (linked || localNextAt === undefined || timeMs < localNextAt || measuringRef.current) return
    setLocalNextAt(undefined)
    startMeasurement()
  }, [linked, localNextAt, timeMs, localPhase, startMeasurement])

  useEffect(() => () => {
    clearNibpMeasurementForAlarms()
    clearTimers()
    clearLongPressTimer()
    void audioContextRef.current?.close()
  }, [clearTimers, clearLongPressTimer])

  const shared = linked?.state
  const previous = useRef<LinkedNibp['state']>(undefined)
  useEffect(() => {
    if (!shared) return
    const before = previous.current
    previous.current = shared
    if (before && before.generation !== shared.generation) clearNibpMeasurementForAlarms()
    if (before && shared.active && shared.cycle !== before.cycle) {
      setOpen(false)
      playNibpStartSound(audioContextRef)
    }
    const result = shared.reading
    if (result && (before?.generation !== shared.generation || result.cycle !== before?.reading?.cycle)) {
      const monitor = linked?.localMonitor
      recordNibpMeasurementForAlarms(result, monitor && (limits => monitor.cuffLimits(result.cycle, result.measuredAt, limits)))
      // A reattached page restores the alarm source without logging a new measurement.
      if (before && linked?.instructor) logMeasurement(result, result.interval)
    }
  }, [shared, linked?.instructor, linked?.localMonitor])

  const interval = linked ? shared?.interval ?? 'off' : localInterval
  const nextAt = linked ? shared?.nextAt : localNextAt
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!shared?.active && (shared?.nextAt === undefined || shared.rate === 0)) return
    const timer = window.setInterval(() => setTick(value => value + 1), shared?.active ? 80 : 250)
    return () => window.clearInterval(timer)
  }, [shared?.active, shared?.nextAt, shared?.rate])
  const now = shared ? shared.now + (performance.now() - shared.receivedAt) : performance.now()
  const cuff = shared?.active && cuffAt(shared.active.peak, Math.max(0, now - shared.active.startedAt))
  const phase = linked ? cuff?.phase ?? 'idle' : localPhase
  const cuffPressure = linked ? cuff?.pressure ?? 0 : localPressure
  const cycleTime = shared ? shared.cycleTime + (performance.now() - shared.receivedAt) * shared.rate : timeMs
  const remainingMs = nextAt === undefined ? 0 : Math.max(0, nextAt - cycleTime)
  const remaining = interval !== 'off' && nextAt !== undefined ? clamp(remainingMs / INTERVAL_MS[interval], 0, 1) : null

  const select = (command: NibpCommand) => {
    setOpen(false)
    pause.run('NIBP ' + command.toUpperCase(), () => applyCommand(command))
  }

  const applyCommand = (command: NibpCommand) => {
    if (linked) {
      linked.send(command)
      return
    }
    if (command !== 'stat') {
      setIntervalMode(command)
      intervalRef.current = command
      setLocalNextAt(undefined)
    }
    if (command !== 'off') startMeasurement()
  }

  const handlePointerDown = (event: React.PointerEvent) => {
    if (!event.isPrimary || event.button !== 0) return
    clearLongPressTimer()
    longPressTriggeredRef.current = false
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null
      longPressTriggeredRef.current = true
      select('stat')
    }, LONG_PRESS_MS)
  }

  const handleClick = (event: React.MouseEvent, toggle: boolean) => {
    // A held pointer also emits a click on release. Keep keyboard activation.
    if (event.detail !== 0 && longPressTriggeredRef.current) return
    setOpen(value => toggle ? !value : true)
  }

  if (!host) return null

  const shownReading = linked ? shared?.reading : v2Reading === undefined ? reading : v2Reading
  const status = phase === 'idle'
    ? (shownReading ? `${shownReading.systolic}/${shownReading.diastolic}` : '—/—')
    : `${cuffPressure}`
  const meanDetail = phase === 'idle' && shownReading ? `MAP ${shownReading.mean}` : null
  const cycleDetail = interval === 'off' ? null : `Cycle ${interval.toUpperCase()}`
  const phaseDetail = phase === 'idle' ? (shared?.requested ? 'Starting…' : cycleDetail) : `Cuff mmHg · ${phase === 'inflating' ? 'inflating' : 'measuring'}`

  return createPortal(<>
    <div ref={tileRef} onPointerDown={handlePointerDown} onPointerUp={clearLongPressTimer}
      onPointerCancel={clearLongPressTimer} onPointerLeave={clearLongPressTimer}
      onContextMenu={event => event.preventDefault()} className={`edumon-control-tile edumon-nibp-tile ${phase !== 'idle' ? 'measuring' : ''}`}>
      <button type="button" className="edumon-nibp-display-button" onClick={event => handleClick(event, true)} aria-expanded={open} aria-haspopup="dialog" title="NIBP — tap for controls or hold for one reading">
        <span>NIBP</span><strong>{status}</strong>
        {meanDetail && <small className="edumon-nibp-map">{meanDetail}</small>}
        {phaseDetail && <small className="edumon-nibp-phase-detail">{phaseDetail}</small>}
      </button>
      <button type="button" className="edumon-nibp-start-button" onClick={event => handleClick(event, false)} title="Press to open NIBP controls. Long press for one immediate reading." aria-label="Start NIBP">
        <span className="edumon-nibp-start-label">START</span><span className="edumon-nibp-start-icon" aria-hidden="true">▶</span>
      </button>
      {remaining !== null && <div className="edumon-nibp-countdown" role="progressbar"
        aria-label="Time remaining until next NIBP cycle" aria-valuenow={Math.round(remaining * 100)}
        aria-valuetext={`${Math.ceil(remainingMs / 1000)} seconds remaining`}>
        <div style={{ width: `${remaining * 100}%` }} />
      </div>}
    </div>
    {open && (
      <div ref={popoverRef} className="edumon-nibp-popover" role="dialog" aria-label="NIBP measurement settings">
        <div className="edumon-nibp-popover-heading"><strong>NIBP</strong><span>Measurement interval</span></div>
        <div className="edumon-nibp-intervals">
          <button type="button" title="One reading without changing the cycle" onClick={() => select('stat')}>STAT</button>
          {(['2m', '3m', '5m'] as NibpInterval[]).map((option) => <button key={option} type="button" className={interval === option ? 'active' : ''} onClick={() => select(option)}>{option.toUpperCase()}</button>)}
          <button type="button" className={interval === 'off' ? 'active' : ''} onClick={() => select('off')}>Off</button>
        </div>
      </div>
    )}
  </>, host)
}
