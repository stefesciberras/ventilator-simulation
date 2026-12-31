import { exportActionRuntimeState, importActionRuntimeState } from '../edusim/actions/ActionRuntime'
import { validLocalInstances } from '../edusim/actions/localDrugCheckpoint'
import { getCachedEdusimActionDefinition, type EdusimActionEnvironment, type EdusimActionDefinition } from './actionLibrary'
import { ANAESTH_SCENARIO_MONITORING_CONTROLS } from './scenarioMonitoring'

type Events = ReturnType<typeof exportActionRuntimeState>
const displayIds = new Set<string>(ANAESTH_SCENARIO_MONITORING_CONTROLS.map(control => control.actionId))

// Keep scenario events separate from both ordinary drug recovery and local
// display visibility. Restore instances, never activated commands.
export function captureScenarioEvents(): Events | undefined {
  const state = exportActionRuntimeState()
  const keep = (item: { actionKind?: string; actionId: string }) => item.actionKind === 'event' && !displayIds.has(item.actionId)
  const activeEffects = state.activeEffects.filter(keep)
  const activeToggleActions = state.activeToggleActions.filter(keep)
  if (activeEffects.length || activeToggleActions.length) return { ...state, activeEffects, activeToggleActions }
}

export function restoreScenarioEvents(saved: Events, time: number, environment: EdusimActionEnvironment, fallback: EdusimActionDefinition[]) {
  if (!validLocalInstances(saved, time, 'event')) return false
  const allowed = (id: string) => {
    const definition = getCachedEdusimActionDefinition(id, environment) ?? fallback.find(item => item.id === id)
    return definition?.kind === 'event' && !displayIds.has(id) ? definition : null
  }
  if (!saved.activeEffects.every(item => {
    const definition = allowed(item.actionId)
    return definition?.short_press_action === item.mode && definition.effects.some(effect =>
      effect.id === item.effect.id && effect.target === item.effect.target && effect.operation === item.effect.operation)
  }) || !saved.activeToggleActions.every(item => allowed(item.actionId)?.short_press_action === 'toggle')) return false
  const current = exportActionRuntimeState()
  importActionRuntimeState({
    ...current, simulationTime: saved.simulationTime, counter: Math.max(current.counter, saved.counter),
    activeEffects: [...current.activeEffects.filter(item => item.actionKind !== 'event' || displayIds.has(item.actionId)), ...saved.activeEffects],
    activeToggleActions: [...current.activeToggleActions.filter(item => item.actionKind !== 'event' || displayIds.has(item.actionId)), ...saved.activeToggleActions],
  })
  return true
}
