import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ScenarioBranch,
  ScenarioDefinition,
  ScenarioMediaContent,
  ScenarioQuestionContent,
  ScenarioQuestionOption,
  ScenarioRuntimeAdapter,
  ScenarioStage,
  ScenarioStageContent,
  ScenarioStageContext,
  ScenarioTransition,
} from './domain'
import { setScenarioRuntimeTriggerInfo, type ScenarioRuntimeTriggerInfo } from './runtimeUiState'
import { LOPPJUSIM_RUN_SCENARIO_EVENT, LOPPJUSIM_SIMULATION_RESET_EVENT } from '../../core/platformEvents'
import { resolveTeachingScenarioTransition } from './resolveTransition'
import { standaloneRun, markPending, clearPending, interrupted, logStage, type StandaloneBinding, type StandaloneRun, type StandaloneRecord, type StandaloneIntent } from './standalone'
import { scenarioStorageKey } from '../../core/localRunScope'

export { resolveTeachingScenarioTransition, type TeachingScenarioTransitionResolution } from './resolveTransition'

export type TeachingScenarioMediaContent = ScenarioMediaContent
export type TeachingScenarioQuestionContent = ScenarioQuestionContent
export type TeachingScenarioQuestionOption = ScenarioQuestionOption
export type TeachingScenarioStageContent = ScenarioStageContent
export type TeachingScenarioTransition = ScenarioTransition
export type TeachingScenarioStage<TSnapshot, TTrigger> = ScenarioStage<TSnapshot, TTrigger>
export type TeachingScenarioBranch<TTrigger> = ScenarioBranch<TTrigger>
export type TeachingScenarioDefinition<TSnapshot, TTrigger> = ScenarioDefinition<TSnapshot, TTrigger>
export type TeachingScenarioStageContext<TSnapshot, TTrigger> = ScenarioStageContext<TSnapshot, TTrigger>
export type TeachingScenarioRuntimeAdapter<TSnapshot, TTrigger, TContext> = ScenarioRuntimeAdapter<TSnapshot, TTrigger, TContext>

export type TeachingScenarioRuntimeStatus = 'idle' | 'running' | 'complete'

export interface TeachingScenarioRuntimeSnapshot {
  scenarioId: string
  stageIndex: number
  stageStartedSimulationTime: number
  status: Exclude<TeachingScenarioRuntimeStatus, 'idle'>
  timeTriggerPaused?: boolean
  timeTriggerPauseStartedSimulationTime?: number | null
}

interface PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> {
  version: 2
  scenario: TeachingScenarioDefinition<TSnapshot, TTrigger>
  snapshot: TeachingScenarioRuntimeSnapshot
  lastActivityAt: number
  savedAt: number
  simulationTime: number
  recoveryState?: unknown
  standalone?: StandaloneRecord
  playback?: { runId: string; visit: number; seconds: number }
}

export interface TeachingScenarioRunEventDetail<TSnapshot, TTrigger> {
  definition: TeachingScenarioDefinition<TSnapshot, TTrigger>
  simulationTime?: number
}

export const SCENARIO_RECOVERY_AUTO_RESUME_MS = 5 * 60 * 1000
export const SCENARIO_RECOVERY_EXPIRY_MS = 60 * 60 * 1000
const SCENARIO_RECOVERY_CHECKPOINT_MS = 5000

const runtimePersistenceKey = () => {
  if (typeof window === 'undefined') return null
  const assignment = new URLSearchParams(window.location.search).get('assignment')
  const path = scenarioStorageKey(window.location.pathname)
  return assignment ? path + ':assignment:' + assignment : path
}

// Assignments are independent runs, even in two tabs of the same browser.
const runtimeStorage = () => new URLSearchParams(window.location.search).has('assignment')
  ? window.sessionStorage : window.localStorage

function humaniseIdentifier(value: unknown) {
  return String(value ?? '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (letter) => letter.toUpperCase())
}

function actorSuffix(trigger: Record<string, unknown>) {
  const actor = trigger.actor
  if (typeof actor !== 'string' || !actor) return ''
  return ` · ${humaniseIdentifier(actor)}`
}

function isTimeTrigger(trigger: unknown) {
  return Boolean(trigger && typeof trigger === 'object' && String((trigger as Record<string, unknown>).type ?? '') === 'time')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function describeTrigger(
  trigger: unknown,
  id: string,
  targetLabel: string | undefined,
  timing: {
    stageStartedSimulationTime: number
    currentSimulationTime: number
    paused: boolean
    onTogglePause: () => void
  },
  onForce?: () => void | Promise<void>,
): ScenarioRuntimeTriggerInfo | null {
  if (!trigger || typeof trigger !== 'object') return null
  const value = trigger as Record<string, unknown>
  const type = String(value.type ?? '')
  if (!type || type === 'manual') return null

  let label = humaniseIdentifier(type)
  let detail = ''
  if (type === 'time') {
    const durationSeconds = Math.max(0, Number(value.seconds ?? 0) || 0)
    const elapsedSeconds = Math.max(0, timing.currentSimulationTime - timing.stageStartedSimulationTime)
    const remainingSeconds = Math.max(0, durationSeconds - elapsedSeconds)
    return {
      id,
      label: 'Time elapsed',
      detail: targetLabel ? `→ ${targetLabel}` : 'Automatic advance',
      kind: 'time',
      remainingSeconds,
      paused: timing.paused,
      onTogglePause: timing.onTogglePause,
    }
  } else if (type === 'condition') {
    label = 'Measurement condition'
    const operator = value.operator === 'lt' ? '<' : value.operator === 'gt' ? '>' : '='
    detail = `${humaniseIdentifier(value.metric)} ${operator} ${String(value.value ?? '')}`
  } else if (type === 'patient-change') {
    label = 'Patient parameter changed'
    detail = `${humaniseIdentifier(value.parameter)}${actorSuffix(value)}`
  } else if (type === 'parameter-change') {
    label = 'Parameter changed'
    detail = `${humaniseIdentifier(value.parameterId ?? value.snapshotPath)}${actorSuffix(value)}`
  } else if (type === 'action') {
    label = 'Ventilator parameter changed'
    detail = `${humaniseIdentifier(value.parameter)}${actorSuffix(value)}`
  } else if (type === 'device-action') {
    label = 'Device action'
    detail = `${humaniseIdentifier(value.action)}${actorSuffix(value)}`
  } else if (type === 'clinical-action') {
    label = 'Drug / event action'
    detail = `${humaniseIdentifier(value.actionId)}${actorSuffix(value)}`
  } else if (type === 'question-any') {
    label = 'Question answered'
    detail = 'Any answer'
  } else if (type === 'question-correct') {
    label = 'Question answered'
    detail = 'Correct answer'
  } else if (type === 'media-ended') {
    label = 'Media finished'
    detail = 'Playback ended'
  } else if (type === 'media-acknowledged') {
    label = 'Media acknowledged'
    detail = 'Acknowledgement received'
  }

  if (targetLabel) detail = detail ? `${detail} → ${targetLabel}` : `→ ${targetLabel}`
  return { id, label, detail, kind: 'informational', onForce }
}

function recoveryAgeLabel(ageMs: number) {
  const minutes = Math.max(1, Math.round(ageMs / 60000))
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

/** Product-neutral scenario sequencer with short-term crash/refresh recovery. */
export function useTeachingScenarioRuntime<TSnapshot, TTrigger, TContext>(
  adapter: TeachingScenarioRuntimeAdapter<TSnapshot, TTrigger, TContext>,
  restoreOnMount = true,
  binding?: StandaloneBinding<TSnapshot, TTrigger>,
  linked = false,
) {
  const [scenario, setScenario] = useState<TeachingScenarioDefinition<TSnapshot, TTrigger> | null>(null)
  const [stageIndex, setStageIndex] = useState(0)
  const [stageStartedSimulationTime, setStageStartedSimulationTime] = useState(0)
  const [status, setStatus] = useState<TeachingScenarioRuntimeStatus>('idle')
  const [persistenceReady, setPersistenceReady] = useState(false)
  const [timeTriggerPaused, setTimeTriggerPaused] = useState(false)
  const [timeTriggerPauseStartedSimulationTime, setTimeTriggerPauseStartedSimulationTime] = useState<number | null>(null)
  const transitionBusyRef = useRef(false)
  const run = useRef<StandaloneRun<TSnapshot, TTrigger> | null>(null)
  const [record, setRecord] = useState<StandaloneRecord | null>(null)
  const active = useRef<StandaloneRecord | null>(null)
  const bindingRef = useRef(binding)
  bindingRef.current = binding
  const storage = () => linked ? sessionStorage : runtimeStorage()
  const keyFor = () => {
    if (!linked) return runtimePersistenceKey()
    const simulation = bindingRef.current?.simulation
    return simulation ? 'loppjusim:scenario:v3:' + simulation.sessionId : null
  }
  const sequence = useRef(0)
  const [error, setError] = useState<string | null>(null)
  // Playback is local presentation state, not a command or a clinical checkpoint.
  const playback = useRef<PersistedTeachingScenarioRuntime<TSnapshot, TTrigger>['playback']>(undefined)
  const positionFor = (current: StandaloneRecord | null) => {
    const value = playback.current
    return current && value && value.runId === current.scope.runId && value.visit === current.checkpoint.visit
      ? value : undefined
  }
  const immediateState = useRef<unknown>(undefined)
  const restoreAttemptedRef = useRef(false)
  const latestSimulationTimeRef = useRef(0)
  const latestContextRef = useRef<TContext | null>(null)
  const stageStartedSimulationTimeRef = useRef(0)
  const lastActivityAtRef = useRef(0)

  const stage = scenario?.stages[stageIndex] ?? null

  const markScenarioActivity = useCallback(() => {
    lastActivityAtRef.current = Date.now()
  }, [])

  useEffect(() => {
    stageStartedSimulationTimeRef.current = stageStartedSimulationTime
  }, [stageStartedSimulationTime])

  const applyStageAt = useCallback(async (
    definition: TeachingScenarioDefinition<TSnapshot, TTrigger>,
    index: number,
    simulationTime: number,
    checkpoint?: (state: unknown) => void,
  ) => {
    const nextStage = definition.stages[index]
    if (!nextStage) return false
    const stageContext: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario: definition,
      stage: nextStage,
      stageIndex: index,
      stageStartedSimulationTime: simulationTime,
      checkpoint,
    }
    await adapter.applyStage(nextStage.snapshot, stageContext)
    latestContextRef.current = null
    latestSimulationTimeRef.current = simulationTime
    stageStartedSimulationTimeRef.current = simulationTime
    markScenarioActivity()
    setScenario(definition)
    setStageIndex(index)
    setStageStartedSimulationTime(simulationTime)
    setTimeTriggerPaused(false)
    setTimeTriggerPauseStartedSimulationTime(null)
    setStatus('running')
    return true
  }, [adapter, markScenarioActivity])

  const stop = useCallback(() => {
    sequence.current++
    run.current = null
    active.current = null
    playback.current = undefined
    immediateState.current = undefined
    setRecord(null)
    setError(null)
    setScenario(null)
    setStageIndex(0)
    setStageStartedSimulationTime(0)
    stageStartedSimulationTimeRef.current = 0
    latestContextRef.current = null
    lastActivityAtRef.current = 0
    setStatus('idle')
    setTimeTriggerPaused(false)
    setTimeTriggerPauseStartedSimulationTime(null)
    transitionBusyRef.current = false
    setScenarioRuntimeTriggerInfo([])
    const key = keyFor()
    if (key) {
      try { storage().removeItem(key); clearPending(key); sessionStorage.removeItem(key + ':owner') } catch { /* optional persistence */ }
    }
  }, [])

  useEffect(() => {
    if (!binding) return
    const reset = () => { if (transitionBusyRef.current) stop() }
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, reset)
    return () => window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, reset)
  }, [binding, stop])

  // The pending marker is written before any side effect. Only the
  // committed snapshot clears it. A later render cannot overwrite that
  // snapshot with a closure from the preceding visit.
  const transact = useCallback(async (
    definition: TeachingScenarioDefinition<TSnapshot, TTrigger>,
    owner: StandaloneRun<TSnapshot, TTrigger>,
    intent: StandaloneIntent, time: number, context?: TContext, forced?: TTrigger,
  ) => {
    const key = keyFor()
    const simulation = bindingRef.current?.simulation
    if (simulation && (intent.kind === 'media-ended' || intent.kind === 'media-acknowledged') &&
        simulation.response?.kind !== intent.kind) return false
    if (simulation && intent.kind === 'answer' && (simulation.response?.kind !== 'answer' ||
        simulation.response.optionId !== intent.optionId)) return false
    if (linked && (!simulation?.ready || (intent.kind !== 'start' && (!record || !simulation.current(record))))) return false
    if (!key || transitionBusyRef.current || bindingRef.current?.checking || bindingRef.current?.instructorId !== owner.scope.instructorId ||
        (intent.kind !== 'start' && (owner !== run.current || owner.scope.runId !== record?.scope.runId || owner.visit() !== record?.checkpoint.visit))) return false
    const generation = ++sequence.current
    const valid = () => {
      const current = bindingRef.current
      return generation === sequence.current && current?.product === owner.scope.product &&
        current?.instructorId === owner.scope.instructorId && (!simulation ||
          (current.simulation?.learnerId === owner.scope.learnerId && current.simulation.generation === owner.scope.generation))
    }
    transitionBusyRef.current = true
    let pending = false
    try {
      const current = definition.stages[stageIndex]
      const stageContext = { scenario: definition, stage: current, stageIndex, stageStartedSimulationTime }
      const result = intent.kind === 'evaluate' && context != null
        ? owner.evaluate(adapter, context, stageContext, timeTriggerPaused, simulation)
        : owner.commit(intent)
      if (!result) return false
      const next = owner.record()
      const index = result.entry ? definition.stages.findIndex(item => item.id === result.to) : stageIndex
      if (index < 0 || !definition.stages[index]) throw new Error('Invalid stage destination.')
      if (simulation) {
        const response = intent.kind === 'answer' || intent.kind === 'media-ended' || intent.kind === 'media-acknowledged'
        next.revision = result.entry || result.complete || response ? simulation.revision + 1 : record?.revision
      }
      if (result.entry || result.complete || (simulation && ['answer', 'media-ended', 'media-acknowledged'].includes(intent.kind))) {
        next.receipt = { id: result.id, from: result.from, to: result.to, visit: result.visit, time, intent: result.intent }
      }
      if (!next.receipt) next.receipt = record?.receipt
      if (result.entry) {
        markPending(key, owner.scope, result.id)
        pending = true
        if (result.executeActionId) {
          if (simulation) {
            if (!await simulation.execute(result.executeActionId)) throw new Error('Action not confirmed.')
          } else if (!adapter.forceTrigger || !forced || context == null) throw new Error('Action not available.')
          else await adapter.forceTrigger(forced, context, { ...stageContext, stillCurrent: valid, commandId: result.id })
          if (!valid()) return false
        }
        let captured: unknown
        await applyStageAt(definition, index, time, value => { captured = value })
        if (!valid()) return false
        if (!captured) throw new Error('Missing product checkpoint.')
        immediateState.current = captured
      } else {
        markScenarioActivity()
        if (result.complete) setStatus('complete')
      }
      const snapshot: TeachingScenarioRuntimeSnapshot = {
        scenarioId: definition.id, stageIndex: index, status: result.complete ? 'complete' : 'running',
        stageStartedSimulationTime: result.entry ? time : stageStartedSimulationTime,
        timeTriggerPaused: !result.entry && timeTriggerPaused,
        timeTriggerPauseStartedSimulationTime: result.entry ? null : timeTriggerPauseStartedSimulationTime,
      }
      const saved: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> = {
        version: 2, scenario: definition, snapshot, standalone: next, playback: positionFor(next), savedAt: Date.now(),
        lastActivityAt: lastActivityAtRef.current, simulationTime: time,
        recoveryState: linked ? {} : immediateState.current ?? adapter.captureRecoveryState?.() ?? latestContextRef.current,
      }
      sessionStorage.setItem(key + ':owner', owner.scope.runId)
      storage().setItem(key, JSON.stringify(saved))
      if (pending) clearPending(key)
      run.current = owner
      active.current = next
      setRecord(next)
      setError(null)
      if (next.receipt?.id === result.id) logStage(next, definition.name)
      return true
    } catch (cause) {
      // Do not continue from a partially applied stage, or retry a dose.
      if (valid()) {
        run.current = null
        active.current = null
        setRecord(null)
        setStatus('idle')
        setError(pending ? 'Scenario interrupted. Check the patient and Session Log before starting again.' :
          cause instanceof Error ? cause.message : 'Unable to save scenario.')
      }
      return false
    } finally {
      if (generation === sequence.current) transitionBusyRef.current = false
    }
  }, [adapter, applyStageAt, markScenarioActivity, record, stageIndex, stageStartedSimulationTime, timeTriggerPaused, timeTriggerPauseStartedSimulationTime])

  const start = useCallback(async (definition: TeachingScenarioDefinition<TSnapshot, TTrigger>, simulationTime: number, local = true) => {
    if (!definition.stages.length) throw new Error('Scenario has no stages.')
    if (linked && (!binding?.simulation?.ready || !restoreAttemptedRef.current || !local)) {
      if (binding?.instructorId) setError('Connect the candidate monitor before starting a simulation scenario.')
      return false
    }
    if (binding && local) {
      if (!binding.instructorId || binding.checking) return false
      try {
        return await transact(definition, standaloneRun(binding, definition), { kind: 'start' }, simulationTime)
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to start scenario.')
        return false
      }
    }
    run.current = null
    active.current = null
    setRecord(null)
    return applyStageAt(definition, 0, simulationTime)
  }, [applyStageAt, binding, transact])

  useEffect(() => {
    const runScenario = (event: Event) => {
      const detail = (event as CustomEvent<TeachingScenarioRunEventDetail<TSnapshot, TTrigger>>).detail
      if (!detail?.definition?.stages?.length) return
      const requestedTime = Number(detail.simulationTime)
      const simulationTime = Number.isFinite(requestedTime) ? requestedTime : latestSimulationTimeRef.current
      if (linked && !bindingRef.current) return
      const resolve = bindingRef.current?.resolveLaunch
      const definition = resolve ? resolve(detail.definition) : detail.definition
      if (definition) void start(definition, simulationTime)
    }
    window.addEventListener(LOPPJUSIM_RUN_SCENARIO_EVENT, runScenario)
    return () => window.removeEventListener(LOPPJUSIM_RUN_SCENARIO_EVENT, runScenario)
  }, [start])

  const submit = useCallback((intent: StandaloneIntent) => {
    if (!scenario || !run.current || status !== 'running') return Promise.resolve(false)
    return transact(scenario, run.current, intent, latestSimulationTimeRef.current)
  }, [scenario, status, transact])

  const advance = useCallback(async (simulationTime: number) => {
    if (!scenario || status !== 'running' || transitionBusyRef.current) return false
    const nextIndex = stageIndex + 1
    if (run.current) return transact(scenario, run.current, scenario.stages[nextIndex]
      ? { kind: 'override', stageId: scenario.stages[nextIndex].id } : { kind: 'finish' }, simulationTime)
    if (nextIndex >= scenario.stages.length) {
      markScenarioActivity()
      setStatus('complete')
      return true
    }
    transitionBusyRef.current = true
    try {
      return await applyStageAt(scenario, nextIndex, simulationTime)
    } finally {
      transitionBusyRef.current = false
    }
  }, [applyStageAt, markScenarioActivity, scenario, stageIndex, status, transact])

  const goToStage = useCallback(async (stageId: string, simulationTime: number) => {
    if (!scenario || status !== 'running' || transitionBusyRef.current) return false
    const index = scenario.stages.findIndex((candidate) => candidate.id === stageId)
    if (index < 0) return false
    if (run.current) return transact(scenario, run.current, { kind: 'override', stageId }, simulationTime)
    transitionBusyRef.current = true
    try {
      return await applyStageAt(scenario, index, simulationTime)
    } finally {
      transitionBusyRef.current = false
    }
  }, [applyStageAt, scenario, status, transact])

  const forceTriggerTransition = useCallback(async (trigger: TTrigger, targetStageId?: string, pathId?: string) => {
    if (!scenario || !stage || status !== 'running' || transitionBusyRef.current) return false
    const context = latestContextRef.current
    if (adapter.forceTrigger && context == null) return false
    const simulationTime = latestSimulationTimeRef.current
    const destination = targetStageId ? scenario.stages.find(item => item.id === targetStageId) : scenario.stages[stageIndex + 1]
    if (targetStageId && !destination) return false
    if (run.current) {
      const item = trigger as { type?: string; actionId?: string }
      if (item.type === 'clinical-action' && item.actionId) {
        if (!destination) return false
        return transact(scenario, run.current, { kind: 'force', actionId: item.actionId, pathId: pathId ?? null }, simulationTime, context ?? undefined, trigger)
      }
      return transact(scenario, run.current, destination ? { kind: 'override', stageId: destination.id } : { kind: 'finish' }, simulationTime)
    }
    const currentStageContext: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario,
      stage,
      stageIndex,
      stageStartedSimulationTime,
    }
    transitionBusyRef.current = true
    try {
      if (adapter.forceTrigger && context != null) await adapter.forceTrigger(trigger, context, currentStageContext)
      markScenarioActivity()
      if (targetStageId) {
        const targetIndex = scenario.stages.findIndex((candidate) => candidate.id === targetStageId)
        if (targetIndex < 0) return false
        return await applyStageAt(scenario, targetIndex, simulationTime)
      }
      const nextIndex = stageIndex + 1
      if (nextIndex >= scenario.stages.length) {
        setStatus('complete')
        return true
      }
      return await applyStageAt(scenario, nextIndex, simulationTime)
    } finally {
      transitionBusyRef.current = false
    }
  }, [adapter, applyStageAt, markScenarioActivity, scenario, stage, stageIndex, stageStartedSimulationTime, status, transact])

  const toggleTimeTriggerPause = useCallback(() => {
    const now = latestSimulationTimeRef.current
    markScenarioActivity()
    if (timeTriggerPaused) {
      const pauseStarted = timeTriggerPauseStartedSimulationTime ?? now
      const pausedDuration = Math.max(0, now - pauseStarted)
      const adjustedStageStart = stageStartedSimulationTimeRef.current + pausedDuration
      stageStartedSimulationTimeRef.current = adjustedStageStart
      setStageStartedSimulationTime(adjustedStageStart)
      setTimeTriggerPaused(false)
      setTimeTriggerPauseStartedSimulationTime(null)
      return
    }
    setTimeTriggerPauseStartedSimulationTime(now)
    setTimeTriggerPaused(true)
  }, [markScenarioActivity, timeTriggerPaused, timeTriggerPauseStartedSimulationTime])

  const publishTriggerInfo = useCallback((simulationTime: number) => {
    if (!scenario || !stage || status === 'idle') {
      setScenarioRuntimeTriggerInfo([])
      return
    }
    const effectiveSimulationTime = timeTriggerPaused && timeTriggerPauseStartedSimulationTime != null
      ? timeTriggerPauseStartedSimulationTime
      : simulationTime
    const timing = {
      stageStartedSimulationTime,
      currentSimulationTime: effectiveSimulationTime,
      paused: timeTriggerPaused,
      onTogglePause: toggleTimeTriggerPause,
    }
    const info: ScenarioRuntimeTriggerInfo[] = []
    stage.triggers.forEach((trigger, index) => {
      const described = describeTrigger(
        trigger,
        `stage:${stage.id}:${index}`,
        undefined,
        timing,
        isTimeTrigger(trigger) ? undefined : async () => { await forceTriggerTransition(trigger) },
      )
      if (described) info.push(described)
    })
    ;(scenario.branches ?? [])
      .filter((branch) => branch.enabled !== false && (!branch.fromStageId || branch.fromStageId === stage.id))
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .forEach((branch, branchIndex) => {
        const branchTriggers = branch.triggers?.length ? branch.triggers : branch.trigger != null ? [branch.trigger] : []
        const targetLabel = scenario.stages.find((candidate) => candidate.id === branch.toStageId)?.name
        branchTriggers.forEach((trigger, triggerIndex) => {
          const described = describeTrigger(
            trigger,
            `branch:${branch.id ?? branchIndex}:${triggerIndex}`,
            targetLabel,
            timing,
            isTimeTrigger(trigger) ? undefined : async () => { await forceTriggerTransition(trigger, branch.toStageId, branch.id ?? `branch-${scenario.branches?.indexOf(branch)}`) },
          )
          if (described) info.push(described)
        })
      })
    setScenarioRuntimeTriggerInfo(info)
  }, [forceTriggerTransition, scenario, stage, status, stageStartedSimulationTime, timeTriggerPaused, timeTriggerPauseStartedSimulationTime, toggleTimeTriggerPause])

  const evaluate = useCallback(async (context: TContext, simulationTime: number) => {
    latestSimulationTimeRef.current = simulationTime
    latestContextRef.current = context
    publishTriggerInfo(simulationTime)
    if (!scenario || !stage || status !== 'running' || transitionBusyRef.current) return false
    const response = bindingRef.current?.simulation?.response
    if (response && run.current) return transact(scenario, run.current, response, simulationTime)
    const stageContext: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario,
      stage,
      stageIndex,
      stageStartedSimulationTime,
    }
    if (run.current) {
      if (active.current !== record) return false
      immediateState.current = undefined
      return transact(scenario, run.current, { kind: 'evaluate' }, simulationTime, context)
    }
    const triggerMatches = (trigger: TTrigger) => {
      if (timeTriggerPaused && isTimeTrigger(trigger)) return false
      return adapter.triggerMatches(trigger, context, stageContext)
    }
    const outgoingBranches = (scenario.branches ?? []).filter((branch) => !branch.fromStageId || branch.fromStageId === stage.id)
    const resolution = resolveTeachingScenarioTransition({ stageTriggers: stage.triggers, branches: outgoingBranches, triggerMatches })
    if (!resolution) return false
    if (resolution.kind === 'branch') return goToStage(resolution.toStageId, simulationTime)
    return advance(simulationTime)
  }, [adapter, advance, goToStage, publishTriggerInfo, scenario, stage, stageIndex, stageStartedSimulationTime, status, timeTriggerPaused, record, transact])

  const restore = useCallback(async (
    definition: TeachingScenarioDefinition<TSnapshot, TTrigger>,
    snapshot: TeachingScenarioRuntimeSnapshot,
  ) => {
    if (snapshot.scenarioId !== definition.id) throw new Error('Scenario runtime snapshot does not match this scenario.')
    const safeIndex = Math.max(0, Math.min(definition.stages.length - 1, snapshot.stageIndex))
    const restored = await applyStageAt(definition, safeIndex, snapshot.stageStartedSimulationTime)
    if (restored) {
      setTimeTriggerPaused(Boolean(snapshot.timeTriggerPaused))
      setTimeTriggerPauseStartedSimulationTime(snapshot.timeTriggerPauseStartedSimulationTime ?? null)
      if (snapshot.status === 'complete') setStatus('complete')
    }
    return restored
  }, [applyStageAt])

  const runtimeSnapshot = useMemo<TeachingScenarioRuntimeSnapshot | null>(() => {
    if (!scenario || status === 'idle') return null
    return {
      scenarioId: scenario.id,
      stageIndex,
      stageStartedSimulationTime,
      status,
      timeTriggerPaused,
      timeTriggerPauseStartedSimulationTime,
    }
  }, [scenario, stageIndex, stageStartedSimulationTime, status, timeTriggerPaused, timeTriggerPauseStartedSimulationTime])

  const persistRecovery = useCallback((definition: TeachingScenarioDefinition<TSnapshot, TTrigger>, snapshot: TeachingScenarioRuntimeSnapshot) => {
    const key = keyFor()
    if (!key || !lastActivityAtRef.current || transitionBusyRef.current || record !== active.current) return
    try {
      const persisted: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> = {
        version: 2,
        scenario: definition,
        snapshot,
        lastActivityAt: lastActivityAtRef.current,
        savedAt: Date.now(),
        simulationTime: latestSimulationTimeRef.current,
        recoveryState: linked ? {} : immediateState.current ?? adapter.captureRecoveryState?.() ?? latestContextRef.current ?? undefined,
        standalone: record ?? undefined,
        playback: positionFor(record),
      }
      storage().setItem(key, JSON.stringify(persisted))
    } catch {
      // Short-term recovery is best-effort; the live simulation must continue.
    }
  }, [adapter, record])

  const currentBindingForRecovery = (saved: StandaloneRecord) => {
    const simulation = bindingRef.current?.simulation
    return simulation && saved.scope.mode === 'simulation' && saved.scope.sessionId === simulation.sessionId &&
      saved.scope.learnerId === simulation.learnerId && saved.scope.generation === simulation.generation &&
      saved.catalogue === simulation.catalogue && saved.revision !== undefined &&
      (saved.revision === simulation.revision + 1 || simulation.current(saved))
  }

  const restorePersistedRecovery = useCallback(async (persisted: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger>) => {
    const definition = persisted.scenario
    const snapshot = persisted.snapshot
    if (snapshot.scenarioId !== definition.id || !definition.stages.length) throw new Error('Scenario recovery record is invalid.')
    const safeIndex = Math.max(0, Math.min(definition.stages.length - 1, snapshot.stageIndex))
    const recoveredStage = definition.stages[safeIndex]
    const saved = persisted.standalone
    if (linked && (!saved || !currentBindingForRecovery(saved))) throw new Error('Invalid simulation recovery.')
    if (saved) {
      const currentBinding = bindingRef.current
      if (!currentBinding || !persisted.recoveryState || saved.checkpoint.stageId !== recoveredStage.id ||
          saved.checkpoint.complete !== (snapshot.status === 'complete') || snapshot.stageIndex !== safeIndex ||
          !Number.isFinite(persisted.simulationTime) || !Number.isFinite(snapshot.stageStartedSimulationTime)) {
        throw new Error('Invalid standalone scenario checkpoint.')
      }
      run.current = standaloneRun(currentBinding, definition, saved)
      active.current = saved
      const position = persisted.playback
      playback.current = !linked && recoveredStage.content?.kind === 'media' && recoveredStage.content.media.mediaKind === 'video' &&
        position && Number.isFinite(position.seconds) && position.seconds >= 0 ? position : undefined
      immediateState.current = persisted.recoveryState
    }
    let stageForRecovery = recoveredStage
    let snapshotForRecovery = recoveredStage.snapshot
    const stageContextBase: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario: definition,
      stage: recoveredStage,
      stageIndex: safeIndex,
      stageStartedSimulationTime: snapshot.stageStartedSimulationTime,
      recovery: { state: persisted.recoveryState, simulationTime: persisted.simulationTime },
    }

    // The room owns the patient, clinical checkpoint, clock and display.
    // In Simulation rehydrate only the sequencer, never re-enter an authored stage.
    if (!linked && adapter.restoreRecoveryState && persisted.recoveryState !== undefined) {
      await adapter.restoreRecoveryState(persisted.recoveryState, stageContextBase)
    } else if (!linked) {
      // Compatibility for the two existing product contexts. EDUMON exposes its
      // live snapshot as context.state; Vent exposes the full live simulator as
      // context.current while its stage snapshot wraps that state in `.snapshot`.
      if (isRecord(persisted.recoveryState) && 'state' in persisted.recoveryState) {
        snapshotForRecovery = persisted.recoveryState.state as TSnapshot
        stageForRecovery = {
          ...recoveredStage,
          snapshot: snapshotForRecovery,
          appliedVariableIds: undefined,
          transition: { mode: 'immediate' },
          transitionOverrides: undefined,
        }
      } else if (
        isRecord(persisted.recoveryState)
        && 'current' in persisted.recoveryState
        && isRecord(recoveredStage.snapshot)
        && 'snapshot' in recoveredStage.snapshot
      ) {
        snapshotForRecovery = {
          ...(recoveredStage.snapshot as Record<string, unknown>),
          snapshot: persisted.recoveryState.current,
          apply: undefined,
          transition: { mode: 'immediate' },
          transitionOverrides: undefined,
        } as TSnapshot
        stageForRecovery = { ...recoveredStage, snapshot: snapshotForRecovery }
      }
      await adapter.applyStage(snapshotForRecovery, { ...stageContextBase, stage: stageForRecovery })
    }

    latestSimulationTimeRef.current = Number.isFinite(persisted.simulationTime)
      ? persisted.simulationTime
      : snapshot.stageStartedSimulationTime
    stageStartedSimulationTimeRef.current = snapshot.stageStartedSimulationTime
    lastActivityAtRef.current = persisted.lastActivityAt
    setScenario(definition)
    setStageIndex(safeIndex)
    setStageStartedSimulationTime(snapshot.stageStartedSimulationTime)
    setTimeTriggerPaused(Boolean(snapshot.timeTriggerPaused))
    setTimeTriggerPauseStartedSimulationTime(snapshot.timeTriggerPauseStartedSimulationTime ?? null)
    setStatus(snapshot.status)
    if (saved) {
      setRecord(saved)
      logStage(saved, definition.name)
    }
    return true
  }, [adapter])

  useEffect(() => {
    publishTriggerInfo(latestSimulationTimeRef.current)
    return () => setScenarioRuntimeTriggerInfo([])
  }, [publishTriggerInfo])

  useEffect(() => {
    if (linked && (!binding?.simulation?.ready || !binding.instructorId)) return
    if ((!restoreOnMount && !linked) || restoreAttemptedRef.current || binding?.checking) return
    restoreAttemptedRef.current = true
    const key = keyFor()
    if (!key) { setPersistenceReady(true); return }

    let persisted: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> | null = null
    try {
      const raw = storage().getItem(key)
      persisted = raw ? JSON.parse(raw) as PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> : null
    } catch {
      persisted = null
    }

    const discard = () => {
      try { storage().removeItem(key); clearPending(key); sessionStorage.removeItem(key + ':owner') } catch { /* optional persistence */ }
      setPersistenceReady(true)
    }

    if (!binding && persisted?.standalone) {
      setPersistenceReady(true)
      return
    }
    if (binding) {
      try {
        if (interrupted(key, persisted?.standalone)) {
          setError('Scenario interrupted. Check the patient and Session Log before starting again.')
          discard()
          return
        }
        if (persisted && (!binding.instructorId || (persisted.standalone &&
            (binding.instructorId !== persisted.standalone.scope.instructorId ||
              sessionStorage.getItem(key + ':owner') !== persisted.standalone.scope.runId)))) {
          setPersistenceReady(true)
          return
        }
        clearPending(key)
      } catch {
        discard()
        return
      }
    }

    // Legacy records had no activity timestamp and must not resurrect indefinitely.
    if (!persisted?.scenario?.stages?.length || !persisted.snapshot || persisted.version !== 2 || !Number.isFinite(persisted.lastActivityAt)) {
      discard()
      return
    }

    const ageMs = Math.max(0, Date.now() - persisted.lastActivityAt)
    if (!linked && ageMs > SCENARIO_RECOVERY_EXPIRY_MS) {
      discard()
      return
    }

    const safeIndex = Math.max(0, Math.min(persisted.scenario.stages.length - 1, persisted.snapshot.stageIndex))
    const savedStage = persisted.scenario.stages[safeIndex]
    if (!linked && ageMs > SCENARIO_RECOVERY_AUTO_RESUME_MS) {
      const shouldResume = window.confirm(
        `Resume previous scenario?\n\n${persisted.scenario.name}\nStage ${safeIndex + 1}: ${savedStage?.name ?? 'Saved stage'}\nLast used ${recoveryAgeLabel(ageMs)} ago.\n\nResume with the saved patient/device parameters and this stage?`,
      )
      if (!shouldResume) {
        discard()
        return
      }
    }

    // Loading a stage can itself replace the adapter (e.g. a new MV
    // ventilator setting). Only this one-shot restore can release the
    // checkpoint writer; a re-render must not cancel that completion.
    void restorePersistedRecovery(persisted)
      .catch(() => {
        run.current = null
        active.current = null
        setError('Scenario recovery was rejected. Start a new case to continue.')
        discard()
      })
      .finally(() => setPersistenceReady(true))
  }, [restoreOnMount, restorePersistedRecovery, binding?.checking, binding?.instructorId, binding?.simulation?.ready])

  useEffect(() => {
    if (active.current && (!linked || binding) && binding?.instructorId !== active.current.scope.instructorId) stop()
    if (linked && active.current && binding?.simulation && (active.current.scope.generation !== binding.simulation.generation ||
      active.current.scope.learnerId !== binding.simulation.learnerId)) stop()
  }, [binding?.instructorId, binding?.simulation?.generation, binding?.simulation?.learnerId, stop])

  useEffect(() => {
    if (!persistenceReady) return
    const key = keyFor()
    if (!key) return
    if (!scenario || !runtimeSnapshot) {
      if (binding || active.current) return
      try { storage().removeItem(key) } catch { /* optional persistence */ }
      return
    }
    persistRecovery(scenario, runtimeSnapshot)
  }, [persistenceReady, persistRecovery, runtimeSnapshot, scenario, binding])

  useEffect(() => {
    if (!persistenceReady || !scenario || !runtimeSnapshot) return
    // Checkpoint live parameters without extending lastActivityAt. A normal
    // refresh may happen between periodic checkpoints, even while paused.
    const save = () => persistRecovery(scenario, runtimeSnapshot)
    const timer = window.setInterval(save, SCENARIO_RECOVERY_CHECKPOINT_MS)
    window.addEventListener('pagehide', save)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
    }
  }, [persistenceReady, persistRecovery, runtimeSnapshot, scenario])

  return {
    scenario,
    stage,
    stageIndex,
    stageStartedSimulationTime,
    status,
    runtimeSnapshot,
    error,
    record,
    standalone: record ? {
      runId: record.scope.runId, visit: record.checkpoint.visit,
      answerId: record.checkpoint.answers.find(a => a.stageId === stage?.id)?.optionId,
      mediaAcknowledged: record.checkpoint.media.includes('media-acknowledged'),
      mediaEnded: record.checkpoint.media.includes('media-ended'),
      mediaPosition: positionFor(record)?.seconds,
      saveMediaPosition: (seconds: number) => {
        if (!linked && active.current === record && Number.isFinite(seconds) && seconds >= 0) {
          playback.current = { runId: record.scope.runId, visit: record.checkpoint.visit, seconds }
        }
      },
      score: run.current?.score(),
      answer: (optionId: string) => submit({ kind: 'answer', optionId }),
      media: (event: 'ended' | 'acknowledged') => submit({ kind: event === 'ended' ? 'media-ended' : 'media-acknowledged' }),
      choose: (pathId: string) => submit({ kind: 'choose', pathId }),
    } : undefined,
    persistenceReady,
    timeTriggerPaused,
    start,
    stop,
    advance,
    goToStage,
    evaluate,
    restore,
  }
}
