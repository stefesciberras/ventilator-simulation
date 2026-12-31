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
import { LOPPJUSIM_RUN_SCENARIO_EVENT } from '../../core/platformEvents'
import { scenarioStorageKey } from '../../core/localRunScope'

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
}

export interface TeachingScenarioRunEventDetail<TSnapshot, TTrigger> {
  definition: TeachingScenarioDefinition<TSnapshot, TTrigger>
  simulationTime?: number
}

export type TeachingScenarioTransitionResolution =
  | { kind: 'branch'; toStageId: string }
  | { kind: 'advance' }
  | null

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
  } else if (type === 'edusim-action') {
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

/** Branches take priority over linear advancement; product adapters own trigger semantics. */
export function resolveTeachingScenarioTransition<TTrigger>({
  stageTriggers,
  branches = [],
  triggerMatches,
}: {
  stageTriggers: readonly TTrigger[]
  branches?: readonly TeachingScenarioBranch<TTrigger>[]
  triggerMatches: (trigger: TTrigger) => boolean
}): TeachingScenarioTransitionResolution {
  const matchedBranch = [...branches]
    .filter((branch) => branch.enabled !== false)
    .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
    .find((branch) => {
      const triggers = branch.triggers?.length ? branch.triggers : branch.trigger != null ? [branch.trigger] : []
      if (!triggers.length) return false
      return branch.triggerMode === 'all' ? triggers.every(triggerMatches) : triggers.some(triggerMatches)
    })
  if (matchedBranch) return { kind: 'branch', toStageId: matchedBranch.toStageId }
  return stageTriggers.some(triggerMatches) ? { kind: 'advance' } : null
}

/** Product-neutral scenario sequencer with short-term crash/refresh recovery. */
export function useTeachingScenarioRuntime<TSnapshot, TTrigger, TContext>(
  adapter: TeachingScenarioRuntimeAdapter<TSnapshot, TTrigger, TContext>,
  restoreOnMount = true,
) {
  const [scenario, setScenario] = useState<TeachingScenarioDefinition<TSnapshot, TTrigger> | null>(null)
  const [stageIndex, setStageIndex] = useState(0)
  const [stageStartedSimulationTime, setStageStartedSimulationTime] = useState(0)
  const [status, setStatus] = useState<TeachingScenarioRuntimeStatus>('idle')
  const [persistenceReady, setPersistenceReady] = useState(false)
  const [timeTriggerPaused, setTimeTriggerPaused] = useState(false)
  const [timeTriggerPauseStartedSimulationTime, setTimeTriggerPauseStartedSimulationTime] = useState<number | null>(null)
  const transitionBusyRef = useRef(false)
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
  ) => {
    const nextStage = definition.stages[index]
    if (!nextStage) return false
    const stageContext: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario: definition,
      stage: nextStage,
      stageIndex: index,
      stageStartedSimulationTime: simulationTime,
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

  const start = useCallback(async (definition: TeachingScenarioDefinition<TSnapshot, TTrigger>, simulationTime: number) => {
    if (!definition.stages.length) throw new Error('Scenario has no stages.')
    return applyStageAt(definition, 0, simulationTime)
  }, [applyStageAt])

  useEffect(() => {
    const runScenario = (event: Event) => {
      const detail = (event as CustomEvent<TeachingScenarioRunEventDetail<TSnapshot, TTrigger>>).detail
      if (!detail?.definition?.stages?.length) return
      const requestedTime = Number(detail.simulationTime)
      const simulationTime = Number.isFinite(requestedTime) ? requestedTime : latestSimulationTimeRef.current
      void start(detail.definition, simulationTime)
    }
    window.addEventListener(LOPPJUSIM_RUN_SCENARIO_EVENT, runScenario)
    return () => window.removeEventListener(LOPPJUSIM_RUN_SCENARIO_EVENT, runScenario)
  }, [start])

  const stop = useCallback(() => {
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
    const key = runtimePersistenceKey()
    if (key) {
      try { runtimeStorage().removeItem(key) } catch { /* optional persistence */ }
    }
  }, [])

  const advance = useCallback(async (simulationTime: number) => {
    if (!scenario || status !== 'running' || transitionBusyRef.current) return false
    const nextIndex = stageIndex + 1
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
  }, [applyStageAt, markScenarioActivity, scenario, stageIndex, status])

  const goToStage = useCallback(async (stageId: string, simulationTime: number) => {
    if (!scenario || status !== 'running' || transitionBusyRef.current) return false
    const index = scenario.stages.findIndex((candidate) => candidate.id === stageId)
    if (index < 0) return false
    transitionBusyRef.current = true
    try {
      return await applyStageAt(scenario, index, simulationTime)
    } finally {
      transitionBusyRef.current = false
    }
  }, [applyStageAt, scenario, status])

  const forceTriggerTransition = useCallback(async (trigger: TTrigger, targetStageId?: string) => {
    if (!scenario || !stage || status !== 'running' || transitionBusyRef.current) return false
    const context = latestContextRef.current
    if (adapter.forceTrigger && context == null) return false
    const simulationTime = latestSimulationTimeRef.current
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
  }, [adapter, applyStageAt, markScenarioActivity, scenario, stage, stageIndex, stageStartedSimulationTime, status])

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
            isTimeTrigger(trigger) ? undefined : async () => { await forceTriggerTransition(trigger, branch.toStageId) },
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
    const stageContext: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario,
      stage,
      stageIndex,
      stageStartedSimulationTime,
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
  }, [adapter, advance, goToStage, publishTriggerInfo, scenario, stage, stageIndex, stageStartedSimulationTime, status, timeTriggerPaused])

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
    const key = runtimePersistenceKey()
    if (!key || !lastActivityAtRef.current) return
    try {
      const persisted: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> = {
        version: 2,
        scenario: definition,
        snapshot,
        lastActivityAt: lastActivityAtRef.current,
        savedAt: Date.now(),
        simulationTime: latestSimulationTimeRef.current,
        recoveryState: adapter.captureRecoveryState?.() ?? latestContextRef.current ?? undefined,
      }
      runtimeStorage().setItem(key, JSON.stringify(persisted))
    } catch {
      // Short-term recovery is best-effort; the live simulation must continue.
    }
  }, [adapter])

  const restorePersistedRecovery = useCallback(async (persisted: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger>) => {
    const definition = persisted.scenario
    const snapshot = persisted.snapshot
    if (snapshot.scenarioId !== definition.id || !definition.stages.length) throw new Error('Scenario recovery record is invalid.')
    const safeIndex = Math.max(0, Math.min(definition.stages.length - 1, snapshot.stageIndex))
    const recoveredStage = definition.stages[safeIndex]
    let stageForRecovery = recoveredStage
    let snapshotForRecovery = recoveredStage.snapshot
    const stageContextBase: TeachingScenarioStageContext<TSnapshot, TTrigger> = {
      scenario: definition,
      stage: recoveredStage,
      stageIndex: safeIndex,
      stageStartedSimulationTime: snapshot.stageStartedSimulationTime,
      recovery: { state: persisted.recoveryState, simulationTime: persisted.simulationTime },
    }

    if (adapter.restoreRecoveryState && persisted.recoveryState !== undefined) {
      await adapter.restoreRecoveryState(persisted.recoveryState, stageContextBase)
    } else {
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
    return true
  }, [adapter])

  useEffect(() => {
    publishTriggerInfo(latestSimulationTimeRef.current)
    return () => setScenarioRuntimeTriggerInfo([])
  }, [publishTriggerInfo])

  useEffect(() => {
    if (!restoreOnMount || restoreAttemptedRef.current) return
    restoreAttemptedRef.current = true
    const key = runtimePersistenceKey()
    if (!key) { setPersistenceReady(true); return }

    let persisted: PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> | null = null
    try {
      const raw = runtimeStorage().getItem(key)
      persisted = raw ? JSON.parse(raw) as PersistedTeachingScenarioRuntime<TSnapshot, TTrigger> : null
    } catch {
      persisted = null
    }

    const discard = () => {
      try { runtimeStorage().removeItem(key) } catch { /* optional persistence */ }
      setPersistenceReady(true)
    }

    // Legacy records had no activity timestamp and must not resurrect indefinitely.
    if (!persisted?.scenario?.stages?.length || !persisted.snapshot || persisted.version !== 2 || !Number.isFinite(persisted.lastActivityAt)) {
      discard()
      return
    }

    const ageMs = Math.max(0, Date.now() - persisted.lastActivityAt)
    if (ageMs > SCENARIO_RECOVERY_EXPIRY_MS) {
      discard()
      return
    }

    const safeIndex = Math.max(0, Math.min(persisted.scenario.stages.length - 1, persisted.snapshot.stageIndex))
    const savedStage = persisted.scenario.stages[safeIndex]
    if (ageMs > SCENARIO_RECOVERY_AUTO_RESUME_MS) {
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
        try { runtimeStorage().removeItem(key) } catch { /* optional persistence */ }
      })
      .finally(() => setPersistenceReady(true))
  }, [restoreOnMount, restorePersistedRecovery])

  useEffect(() => {
    if (!persistenceReady) return
    const key = runtimePersistenceKey()
    if (!key) return
    if (!scenario || !runtimeSnapshot) {
      try { runtimeStorage().removeItem(key) } catch { /* optional persistence */ }
      return
    }
    persistRecovery(scenario, runtimeSnapshot)
  }, [persistenceReady, persistRecovery, runtimeSnapshot, scenario])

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
