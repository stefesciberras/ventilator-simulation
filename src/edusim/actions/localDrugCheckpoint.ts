import { normaliseEdusimActionEffects } from './ActionEffect'
import {
  exportActionRuntimeState, getActionRuntimeLog, importLocalDrugState, MAX_ACTION_LOG_ENTRIES,
  type ActionRuntimeLogEntry, type ActiveEffect, type ActiveToggleAction,
} from './ActionRuntime'

type Runtime = ReturnType<typeof exportActionRuntimeState>
type Checkpoint = { version: 1; runtime: Runtime; history: ActionRuntimeLogEntry[] }

// Store instances, not dose commands. The active runtime also contains display
// switches and teaching events, which must not be re-enabled by drug recovery.
export function captureLocalDrugs(): Checkpoint | null {
  const state = exportActionRuntimeState()
  const activeEffects = state.activeEffects.filter(a => a.actionKind === 'drug')
  const activeToggleActions = state.activeToggleActions.filter(a => a.actionKind === 'drug')
  const history = getActionRuntimeLog().filter(a => a.actionKind === 'drug')
  if (!activeEffects.length && !activeToggleActions.length && !history.length) return null
  return { version: 1, runtime: { ...state, activeEffects, activeToggleActions }, history }
}

const nonnegative = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0
const id = (v: unknown) => typeof v === 'string' && v.length > 0
const validIds = (v: unknown) => Array.isArray(v) && v.every(id)
const validMode = (mode: unknown) => mode === 'momentary' || mode === 'toggle'

function validInstance(a: ActiveEffect | ActiveToggleAction, time: number, kind: 'drug' | 'event') {
  return a?.actionKind === kind && id(a.actionId) && (a.actionName == null || typeof a.actionName === 'string') &&
    nonnegative(a.intensity) && nonnegative(a.startedAtSimulationTime) && a.startedAtSimulationTime <= time
}

function validEffect(a: ActiveEffect, time: number, counter: number, ids: Set<string>, kind: 'drug' | 'event') {
  if (!validInstance(a, time, kind) || !validMode(a.mode) || !id(a.instanceId) || ids.has(a.instanceId)) return false
  const e = a.effect
  if (!e || !id(e.id) || !Number.isFinite(e.value) || !Number.isFinite(e.priority) ||
      ![e.onsetSeconds, e.durationSeconds, e.recoverySeconds].every(nonnegative)) return false
  const serial = Number(a.instanceId.split(':').at(-1))
  if (!Number.isSafeInteger(serial) || serial < 1 || serial > counter ||
      a.instanceId !== `${a.actionId}:${e.id}:${serial}`) return false
  if (a.stoppedAtSimulationTime !== undefined && (a.mode !== 'toggle' || !nonnegative(a.stoppedAtSimulationTime) ||
      a.stoppedAtSimulationTime < a.startedAtSimulationTime || a.stoppedAtSimulationTime > time)) return false
  // Use the same effect contract as the action library. Reject malformed
  // definitions rather than silently repairing or partially restoring a dose.
  const [normal] = normaliseEdusimActionEffects([e])
  if (!normal || normal.id !== e.id || normal.constraint !== e.constraint ||
      normal.releaseBehaviour !== (e.releaseBehaviour ?? 'recover')) return false
  ids.add(a.instanceId)
  return true
}

export function validLocalInstances(state: Runtime, time: number, kind: 'drug' | 'event'): boolean {
  // Repeated additions of the sample interval and frame delta can differ by
  // a few floating-point units at the same simulated instant.
  const latest = time + 1e-7
  if (!state || !nonnegative(time) || !nonnegative(state.simulationTime) ||
      state.simulationTime > latest || !Number.isSafeInteger(state.counter) || state.counter < 0 ||
      !Array.isArray(state.activeEffects) || !Array.isArray(state.activeToggleActions)) return false
  const ids = new Set<string>()
  if (!state.activeEffects.every(a => validEffect(a, latest, state.counter, ids, kind))) return false
  const toggles = new Set<string>()
  for (const a of state.activeToggleActions) {
    if (!validInstance(a, latest, kind) || !validIds(a.effectIds) || toggles.has(a.actionId)) return false
    toggles.add(a.actionId)
  }
  if (state.activeEffects.some(a => a.mode === 'toggle' && a.stoppedAtSimulationTime == null && !toggles.has(a.actionId))) return false
  return true
}

export function restoreLocalDrugs(saved: Checkpoint, time: number): boolean {
  const state = saved?.runtime
  if (saved?.version !== 1 || !validLocalInstances(state, time, 'drug') ||
      !Array.isArray(saved.history) || saved.history.length > MAX_ACTION_LOG_ENTRIES) return false
  const latest = time + 1e-7
  let previous = 0
  for (const entry of saved.history) {
    if (entry?.actionKind !== 'drug' || !id(entry.actionId) || !Number.isSafeInteger(entry.sequence) ||
        entry.sequence <= previous || !nonnegative(entry.simulationTime) || entry.simulationTime > latest ||
        !['activate', 'deactivate', 'intensity'].includes(entry.type) || !validMode(entry.mode) ||
        (entry.effectIds !== undefined && !validIds(entry.effectIds)) ||
        (entry.intensity !== undefined && !nonnegative(entry.intensity))) return false
    previous = entry.sequence
  }
  importLocalDrugState(state, saved.history)
  return true
}
