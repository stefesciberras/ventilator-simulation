import type { PressureLimits } from '../edumon/alarmSources'
import { edumonAlarmLimits } from '../edumon/alarmLimits.mjs'
import type { EdusimActionDefinition } from '../edumon/actionLibrary'
import { bisTargetForDepth } from '../edumon/sharedAnaestheticMeasurements.mjs'
import { MONITOR_DISPLAY_ACTION_IDS as ids } from '../core/monitorDisplayCapabilities'
import {
  isInstructorMonitorDisplayEnabled, setInstructorMonitorDisplay, subscribeToInstructorMonitorDisplays,
} from '../edumon/monitorDisplayActions'
import {
  exportActionRuntimeState, importActionRuntimeState, isActionToggleRunning, subscribeToActionRuntime,
} from '../edusim/actions/ActionRuntime'

const storageKey = 'loppjusim-v3-candidate-monitor'
type CuffLimits = { cycle: number; measuredAt: number; limits: PressureLimits }
type BisReading = { index: number; displayed: number }
const inRange = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 100

export function initialLinkedBis(depth: number, saved?: BisReading, checkpoint?: number): BisReading {
  // Ignore a default awake reading saved by an older client for a patient
  // whose restored state already includes effective anaesthesia.
  if (saved && (depth === 5 || saved.index < 100)) return saved
  const index = inRange(checkpoint) && (depth === 5 || checkpoint < 100)
    ? checkpoint : bisTargetForDepth(depth)
  return { index, displayed: Math.round(index) }
}

// Only local presentation state belongs here. Never store a claim, replay a
// clinical action or reuse a reading from an earlier simulation reset.
export function candidateMonitor(room: string, generation: number, role: 'candidate' | 'instructor' = 'candidate') {
  // Keep the existing candidate key and never mix the two roles in one tab.
  const key = role === 'candidate' ? storageKey : storageKey + '-instructor'
  const toggles = [ids.bis, ids.invasiveBloodPressure, ids.temperature]
  let saved: { room?: string; generation?: number; enabled?: unknown; bis?: BisReading; cuff?: CuffLimits } = {}
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (data?.room === room && data.generation === generation) saved = data
  } catch { /* Storage may be blocked or malformed. */ }
  const enabled = Array.isArray(saved.enabled) ? saved.enabled : []
  const initialBis = inRange(saved.bis?.index) && inRange(saved.bis?.displayed) ? saved.bis : undefined
  let bis = initialBis
  let cuff = saved.cuff
  let visible: string[] = []
  let attached = false
  const write = () => {
    try { sessionStorage.setItem(key, JSON.stringify({ room, generation, enabled: attached ? visible : enabled, bis, cuff })) }
    catch { /* Continue without tab recovery. */ }
  }
  return {
    // A reattached monitor must not compare a retained reading to newer slider values.
    // Store only its thresholds, scoped to this role, room, generation and completed cycle.
    cuffLimits(cycle: number, measuredAt: number, limits: PressureLimits): PressureLimits {
      const cached = cuff?.limits
      if (cuff?.cycle === cycle && cuff.measuredAt === measuredAt && cached &&
          edumonAlarmLimits.valid({ ...edumonAlarmLimits.defaults, ...cached }) &&
          Object.keys(limits).every(key => Object.hasOwn(cached, key))) return cached
      cuff = { cycle, measuredAt, limits }
      write()
      return limits
    },
    get initialBis() { return bis },
    saveBis(index: number, displayed: number) {
      bis = { index, displayed }
      write()
    },
    attach(definitions: EdusimActionDefinition[]) {
      // The clinical checkpoint deliberately excludes display-only toggles.
      // Merge just those empty toggles without activating or logging them.
      const state = exportActionRuntimeState()
      const restored = definitions.filter(d => toggles.some(id => d.id === id) &&
        enabled.includes(d.id) && d.kind === 'event' && d.short_press_action === 'toggle' &&
        d.effects.length === 0 && !isActionToggleRunning(d.id))
      if (restored.length) {
        const local = restored.map(d => ({
          actionId: d.id, actionName: d.name, actionKind: d.kind, intensity: 1,
          startedAtSimulationTime: state.simulationTime, effectIds: [],
        }))
        importActionRuntimeState({ ...state, activeToggleActions: [...state.activeToggleActions, ...local] })
      }
      setInstructorMonitorDisplay(ids.capnography, enabled.includes(ids.capnography))
      attached = true
      const sync = () => {
        const next: string[] = toggles.filter(isActionToggleRunning)
        if (isInstructorMonitorDisplayEnabled(ids.capnography)) next.push(ids.capnography)
        if (next.join() !== visible.join()) {
          visible = next
          write()
        }
      }
      sync()
      const stopActions = subscribeToActionRuntime(sync)
      const stopDisplays = subscribeToInstructorMonitorDisplays(sync)
      return () => { stopActions(); stopDisplays() }
    },
  }
}

export type CandidateMonitor = ReturnType<typeof candidateMonitor>
