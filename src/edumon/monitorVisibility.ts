import { MONITOR_DISPLAY_ACTION_IDS as ids, type MonitorDisplayActionId } from '../core/monitorDisplayCapabilities'
import { exportActionRuntimeState, importActionRuntimeState, isActionToggleRunning } from '../edusim/actions/ActionRuntime'
import type { EdusimActionDefinition } from './actionLibrary'
import { isInstructorMonitorDisplayEnabled, setInstructorMonitorDisplay } from './monitorDisplayActions'

const toggles = [ids.bis, ids.invasiveBloodPressure, ids.temperature]
type Visibility = { enabled: string[]; local?: string[] }

// Keep the V3 enabled list compatible. The optional local list distinguishes
// instructor-only copies from action toggles; neither is a clinical command.
export function readMonitorVisibility(): Visibility {
  const enabled: string[] = toggles.filter(isActionToggleRunning)
  if (isInstructorMonitorDisplayEnabled(ids.capnography)) enabled.push(ids.capnography)
  const local = toggles.filter(isInstructorMonitorDisplayEnabled)
  return local.length ? { enabled, local } : { enabled }
}

export function restoreMonitorVisibility(saved: Visibility, definitions: readonly EdusimActionDefinition[],
  hiddenByStage: readonly MonitorDisplayActionId[] = []) {
  if (!Array.isArray(saved.enabled) || (saved.local !== undefined && !Array.isArray(saved.local))) return
  const allowed = toggles.filter(id => !hiddenByStage.includes(id))
  const state = exportActionRuntimeState()
  const restored = definitions.filter(d => allowed.some(id => d.id === id) &&
    saved.enabled.includes(d.id) && d.kind === 'event' && d.short_press_action === 'toggle' &&
    d.effects.length === 0 && !isActionToggleRunning(d.id))
  if (restored.length) {
    const local = restored.map(d => ({
      actionId: d.id, actionName: d.name, actionKind: d.kind, intensity: 1,
      startedAtSimulationTime: state.simulationTime, effectIds: [],
    }))
    importActionRuntimeState({ ...state, activeToggleActions: [...state.activeToggleActions, ...local] })
  }
  for (const id of allowed) setInstructorMonitorDisplay(id, saved.local?.includes(id) ?? false)
  if (!hiddenByStage.includes(ids.capnography)) setInstructorMonitorDisplay(ids.capnography, saved.enabled.includes(ids.capnography))
}

export function validMonitorVisibility(value: unknown): value is Visibility {
  if (!value || typeof value !== 'object') return false
  const saved = value as Visibility
  const allowed: string[] = Object.values(ids)
  return Array.isArray(saved.enabled) && saved.enabled.every(id => allowed.includes(id)) &&
    (saved.local === undefined || (Array.isArray(saved.local) && saved.local.every(id => allowed.includes(id))))
}
