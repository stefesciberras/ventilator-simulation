import type { EdusimActionDefinition } from '../edumon/actionLibrary'
import { MONITOR_DISPLAY_ACTION_IDS as ids } from '../core/monitorDisplayCapabilities'
import {
  isInstructorMonitorDisplayEnabled, setInstructorMonitorDisplay, subscribeToInstructorMonitorDisplays,
} from '../edumon/monitorDisplayActions'
import {
  exportActionRuntimeState, importActionRuntimeState, isActionToggleRunning, subscribeToActionRuntime,
} from '../edusim/actions/ActionRuntime'

const storageKey = 'loppjusim-v3-candidate-monitor'
const toggles = [ids.bis, ids.invasiveBloodPressure, ids.temperature]
type BisReading = { index: number; displayed: number }
const inRange = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 100

// Only local presentation state belongs here. Never store a claim, replay a
// clinical action or reuse a reading from an earlier simulation reset.
export function candidateMonitor(room: string, generation: number) {
  let saved: { room?: string; generation?: number; enabled?: unknown; bis?: BisReading } = {}
  try {
    const data = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null')
    if (data?.room === room && data.generation === generation) saved = data
  } catch { /* Storage may be blocked or malformed. */ }
  const enabled = Array.isArray(saved.enabled) ? saved.enabled : []
  const initialBis = inRange(saved.bis?.index) && inRange(saved.bis?.displayed) ? saved.bis : undefined
  let bis = initialBis
  let visible: string[] = []
  const write = () => {
    try { sessionStorage.setItem(storageKey, JSON.stringify({ room, generation, enabled: visible, bis })) }
    catch { /* Continue without tab recovery. */ }
  }
  return {
    initialBis,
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
