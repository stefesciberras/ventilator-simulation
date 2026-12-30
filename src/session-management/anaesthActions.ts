import type { EdusimActionDefinition } from '../edumon/actionLibrary'
import { MONITOR_DISPLAY_ACTION_IDS } from '../core/monitorDisplayCapabilities'
import { DEFAULT_EDUSIM_ACTION_PRIORITY } from '../edusim/actions/ActionEffect'
import {
  activateAction, applyAcceptedAction, clearActionRuntime, clearActionRuntimeLog, deactivateAction,
  exportActionRuntimeState, getActionRuntimeSimulationTime, getActiveToggleActions,
  importActionRuntimeState, setActionIntensity, supersedeActionTarget, type ActiveEffect,
} from '../edusim/actions/ActionRuntime'
import type { ClinicalAdapter, ClinicalCheckpoint, ClinicalCommand } from './clinicalTypes'

const monitors = new Set<string>(Object.values(MONITOR_DISPLAY_ACTION_IDS))
const levels = [0.65, 1, 1.35]
const supportsLevels = (d: EdusimActionDefinition) => ['dose-levels', 'severity-levels'].includes(d.long_press_action ?? '')
const validLevel = (d: EdusimActionDefinition, n: number) => supportsLevels(d) ? levels.includes(n) : n === 1
const requireState = (condition: boolean) => {
  if (!condition) throw new Error('Incompatible action state')
}

export async function pinAnaesthCatalogue(rows: EdusimActionDefinition[], source: 'library' | 'fallback') {
  const definitions = structuredClone(rows)
  const canonical = [...definitions].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const ids = new Set<string>()
  for (const d of canonical) {
    requireState(Boolean(d.id) && d.id.length <= 160 && !ids.has(d.id) && d.environments.includes('edumon-ana'))
    ids.add(d.id)
    requireState(new Set(d.effects.map(e => e.id)).size === d.effects.length)
    requireState(d.effects.every(e => [e.value, e.onsetSeconds, e.durationSeconds, e.recoverySeconds].every(Number.isFinite)))
  }
  // Pin the entire normalized library, not just IDs or updated_at. The origin
  // is part of the revision: a fallback may not silently replace cloud rows.
  const text = JSON.stringify(['anaesth-actions-1', source, levels, canonical], (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value)
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  const catalogue = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
  return { catalogue, definitions, canonical }
}

type Pinned = Awaited<ReturnType<typeof pinAnaesthCatalogue>>
type Running = { instance: string; version: number }

export function createAnaesthActions(pinned: Pinned, clock: (at: number) => void, report: (s: string) => void,
  changed: () => void) {
  const { definitions, canonical, catalogue } = pinned
  const indices = new Map(canonical.map((d, i) => [d.id, i]))
  const index = (action: string) => indices.get(action) ?? -1
  const definition = (i: number) => {
    const d = canonical[i]
    if (!d || monitors.has(d.id)) throw new Error('Unknown clinical action')
    return d
  }
  // Carry the index and its latest numerical sample, never waveform history.
  // Only the instructor can publish checkpoints; a candidate only reads the seed.
  let bisIndex: number | undefined
  let bisSample: ClinicalCheckpoint['bisSample']
  let running = new Map<string, Running>()
  let selections = new Map<string, number>()
  let grants = new Set<string>()

  function checkpoint(position: number): ClinicalCheckpoint {
    const state = exportActionRuntimeState()
    const effects: ClinicalCheckpoint['effects'] = []
    for (const a of state.activeEffects) {
      if (monitors.has(a.actionId)) continue
      const i = index(a.actionId)
      const effectIndex = definition(i).effects.findIndex(e => e.id === a.effect.id)
      requireState(effectIndex >= 0)
      effects.push([i, effectIndex, Number(a.instanceId.split(':').at(-1)), a.intensity,
        a.startedAtSimulationTime, a.stoppedAtSimulationTime ?? null])
    }
    const toggles: ClinicalCheckpoint['toggles'] = []
    for (const a of state.activeToggleActions) {
      if (monitors.has(a.actionId)) continue
      const run = running.get(a.actionId)
      if (!run) throw new Error('Untracked toggle')
      toggles.push([index(a.actionId), a.intensity, a.startedAtSimulationTime, run.instance, run.version])
    }
    // A respiratory substep can trail the committed patient frame. Do not
    // attach a future sample to the clinical checkpoint.
    const sample = bisSample && bisSample.time <= state.simulationTime + 1e-8 ? bisSample : undefined
    return { position, at: state.simulationTime, counter: state.counter, effects, toggles,
      bisIndex: sample?.index ?? (bisSample ? undefined : bisIndex), bisSample: sample,
      selections: Array.from(selections, ([key, value]) => [index(key), value]),
      grants: Array.from(grants, index) }
  }

  function restore(state: ClinicalCheckpoint) {
    const nextRunning = new Map<string, Running>()
    const nextGrants = new Set<string>()
    const nextSelections = new Map<string, number>()
    for (const i of state.grants) {
      const d = definition(i)
      requireState(d.kind === 'event' && d.candidate_access !== 'allowed')
      nextGrants.add(d.id)
    }
    for (const [i, level] of state.selections) {
      const d = definition(i)
      requireState(supportsLevels(d) && validLevel(d, level))
      nextSelections.set(d.id, level)
    }
    const activeToggleActions = state.toggles.map(([i, intensity, start, instance, version]) => {
      const d = definition(i)
      requireState(!nextRunning.has(d.id) && d.short_press_action === 'toggle' && validLevel(d, intensity) && start <= state.at)
      nextRunning.set(d.id, { instance, version })
      return { actionId: d.id, actionName: d.name, actionKind: d.kind, intensity,
        startedAtSimulationTime: start, effectIds: d.effects.map(e => e.id) }
    })
    const seen = new Set<number>()
    const activeEffects = state.effects.map(([i, effectIndex, counter, intensity, start, stop]): ActiveEffect => {
      const d = definition(i)
      const effect = d.effects[effectIndex]
      requireState(Boolean(effect) && !seen.has(counter) && counter > 0 && counter <= state.counter &&
        validLevel(d, intensity) && start <= state.at)
      seen.add(counter)
      if (stop !== null) requireState(d.short_press_action === 'toggle' && start <= stop && stop <= state.at)
      else if (d.short_press_action === 'toggle') {
        const toggle = activeToggleActions.find(a => a.actionId === d.id)
        requireState(Boolean(toggle) && toggle?.startedAtSimulationTime === start && toggle.intensity === intensity)
      }
      return { instanceId: d.id + ':' + effect.id + ':' + counter, actionId: d.id, actionName: d.name,
        actionKind: d.kind, mode: d.short_press_action, intensity, startedAtSimulationTime: start,
        stoppedAtSimulationTime: stop ?? undefined,
        effect: { ...effect, priority: effect.priority ?? d.priority ?? DEFAULT_EDUSIM_ACTION_PRIORITY } }
    })
    // Keep local display switches independent of clinical recovery.
    const local = exportActionRuntimeState()
    running = nextRunning
    grants = nextGrants
    selections = nextSelections
    importActionRuntimeState({ simulationTime: state.at, counter: state.counter, activeEffects,
      activeToggleActions: [...activeToggleActions, ...local.activeToggleActions.filter(a => monitors.has(a.actionId))] })
    if (!bisSample || (state.bisSample && state.bisSample.time > bisSample.time)) {
      bisIndex = state.bisIndex
      bisSample = state.bisSample
    }
    clock(state.at)
    changed()
  }

  function approve(command: ClinicalCommand, actor: 'instructor' | 'candidate') {
    if (command.op === 'override') return actor === 'instructor'
    const d = canonical[index(command.action)]
    if (!d || monitors.has(d.id)) return false
    if (command.op === 'grant') return actor === 'instructor' && d.kind === 'event' && d.candidate_access !== 'allowed'
    if (actor === 'candidate' && d.candidate_access !== 'allowed' && !grants.has(d.id)) return false
    if (!validLevel(d, command.intensity)) return false
    const run = running.get(d.id)
    if (command.instance !== (run?.instance ?? null) || command.version !== (run?.version ?? 0)) return false
    if (command.op === 'select') return !run && supportsLevels(d)
    if (command.op === 'pulse') return d.short_press_action === 'momentary'
    if (d.short_press_action !== 'toggle') return false
    if (command.op === 'start') return !run
    if (command.op === 'stop') return Boolean(run)
    return Boolean(run) && supportsLevels(d)
  }

  function apply(command: ClinicalCommand, id: string, at: number, recovering: boolean) {
    // The instructor already validated the actor. Recheck the local run before
    // mutation; a late stop must not turn a replacement infusion on or off.
    if (!approve(command, 'instructor')) throw new Error('Stale action instance')
    applyAcceptedAction(id, at, recovering, () => {
      if (command.op === 'override') {
        supersedeActionTarget(command.target)
        for (const key of running.keys()) if (!getActiveToggleActions().some(a => a.actionId === key)) running.delete(key)
        return
      }
      const d = definition(index(command.action))
      if (command.op === 'grant') {
        if (command.allowed) grants.add(d.id)
        else grants.delete(d.id)
        return
      }
      if (supportsLevels(d) && command.op !== 'stop') selections.set(d.id, command.intensity)
      if (command.op === 'select') return
      if (command.op === 'level') {
        setActionIntensity(d.id, command.intensity)
        running.set(d.id, { instance: command.instance!, version: command.version + 1 })
      } else if (command.op === 'stop') {
        deactivateAction(d.id)
        running.delete(d.id)
      } else {
        activateAction(d, at, command.intensity)
        if (command.op === 'start') running.set(d.id, { instance: id, version: 1 })
      }
    })
    changed()
  }

  const adapter: ClinicalAdapter = {
    catalogue, checkpoint, restore, approve, apply, report, clock: getActionRuntimeSimulationTime,
    reset() {
      bisIndex = undefined
      bisSample = undefined
      running.clear()
      selections.clear()
      clearActionRuntime()
      clearActionRuntimeLog()
      changed()
    },
  }

  function command(d: EdusimActionDefinition, intensity: number, selecting: boolean): ClinicalCommand {
    const run = running.get(d.id)
    const op = selecting ? run ? 'level' : 'select'
      : d.short_press_action === 'momentary' ? 'pulse' : run ? 'stop' : 'start'
    return { op, action: d.id, intensity, instance: run?.instance ?? null, version: run?.version ?? 0 }
  }

  return { adapter, command, definitions,
    get bisIndex() { return bisIndex },
    get bisSample() { return bisSample },
    saveBis: (sample: NonNullable<ClinicalCheckpoint['bisSample']>) => {
      if (bisSample && sample.time < bisSample.time) return
      bisIndex = sample.index
      bisSample = sample
    },
    level: (key: string) => selections.get(key),
    granted: (key: string) => grants.has(key) }
}

export type AnaesthActions = ReturnType<typeof createAnaesthActions>
