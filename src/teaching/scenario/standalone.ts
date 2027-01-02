import type { ScenarioDefinition, ScenarioStageContext, ScenarioRuntimeAdapter } from './domain'
import { createScenarioExecution, type ScenarioCheckpoint, type ScenarioIntent, type ScenarioScope, type Fact } from './execution'
import type { ExecutionDocument, ExecutionTrigger, ScenarioCapabilities } from './executionDocument'
import { recordSessionLogEvent, fetchStandaloneSessionLogEntries, withSessionLogActor } from '../session/sessionLog'
import type { ScenarioProductId } from './products'

export interface SimulationBinding<T> {
  sessionId: string
  learnerId: string
  generation: number
  catalogue: string
  ready: boolean
  current: (record: StandaloneRecord) => boolean
  accepted: (trigger: T) => Fact[]
  execute: (actionId: string) => Promise<boolean>
  response?: StandaloneIntent
  revision: number
}

export interface StandaloneBinding<S, T> {
  simulation?: SimulationBinding<T>
  product: ScenarioProductId
  instructorId: string | null
  checking: boolean
  resolveLaunch?: (definition: ScenarioDefinition<S, T>) => ScenarioDefinition<S, T> | undefined
  prepare: (definition: ScenarioDefinition<S, T>) => { document: ExecutionDocument; capabilities: ScenarioCapabilities }
}

export interface StandaloneRecord {
  scope: ScenarioScope
  catalogue?: string
  revision?: number
  checkpoint: ScenarioCheckpoint
  receipt?: { id: string; from: string | null; to: string | null; intent: string; visit: number; time: number }
}

export type StandaloneIntent = ScenarioIntent

export function standaloneRun<S, T>(binding: StandaloneBinding<S, T>, definition: ScenarioDefinition<S, T>, saved?: StandaloneRecord) {
  const { instructorId, product, simulation } = binding
  if (!instructorId) throw new Error('Sign in to run this scenario.')
  const { document, capabilities } = binding.prepare(definition)
  // The execution contract drops disabled branches; keep the native mapping
  // aligned with the authored document, not the filtered execution copy.
  const scope: ScenarioScope = {
    mode: simulation ? 'simulation' : 'standalone', product, instructorId, learnerId: simulation?.learnerId ?? null, generation: simulation?.generation ?? 0,
    definitionId: definition.id, revision: definition.revision ?? definition.id,
    sessionId: simulation?.sessionId ?? 'local', runId: saved?.scope.runId ?? crypto.randomUUID(),
  }
  if (saved && saved.catalogue !== simulation?.catalogue) throw new Error('Scenario catalogue changed.')
  const execution = createScenarioExecution(scope, document, capabilities, saved?.checkpoint)
  const record = (): StandaloneRecord => ({ scope, catalogue: simulation?.catalogue, checkpoint: execution.checkpoint() })
  const visit = () => execution.checkpoint().visit
  const commit = (intent: StandaloneIntent, automatic?: (t: ExecutionTrigger) => boolean, accepted?: Fact[]) => {
    const current = execution.checkpoint()
    const sequence = current.commandIds.length + 1
    const learner = simulation && (intent.kind === 'answer' || intent.kind === 'media-ended' || intent.kind === 'media-acknowledged')
    return execution.commit(learner ? simulation.learnerId : instructorId, {
      ...intent, key: execution.key, sequence, visit: current.visit, id: scope.runId + ':' + sequence,
    }, automatic, accepted)
  }
  // Match native triggers by their position, not generated Studio trigger IDs.
  // The product owns clock, metric, parameter and device semantics.
  function evaluate<C>(adapter: ScenarioRuntimeAdapter<S, T, C>, context: C, stage: ScenarioStageContext<S, T>, paused: boolean, live = simulation) {
    const pairs = new Map<string, T>()
    const triggers: ExecutionTrigger[] = []
    const link = (shared: ExecutionTrigger[], native: T[]) => {
      if (shared.length !== native.length) throw new Error('Scenario trigger mismatch.')
      triggers.push(...shared)
      shared.forEach((trigger, index) => pairs.set(trigger.id, native[index]))
    }
    link(document.stages[stage.stageIndex].triggers, stage.stage.triggers)
    document.branches.forEach((path, index) => {
      if (path.enabled === false || (path.fromStageId && path.fromStageId !== stage.stage.id)) return
      const branch = definition.branches?.[index]
      if (!branch || branch.toStageId !== path.toStageId) throw new Error('Scenario branch mismatch.')
      link(path.triggers?.length ? path.triggers : [path.trigger], branch.triggers?.length ? branch.triggers : [branch.trigger])
    })
    const matches = (trigger: ExecutionTrigger) => {
      const native = pairs.get(trigger.id)
      return native != null && !(paused && trigger.type === 'time') && adapter.triggerMatches(native, context, stage)
    }
    if (live) {
      const accepted = triggers.flatMap(t => t.type === 'action' || t.type === 'clinical-action'
        ? live.accepted(pairs.get(t.id)!) : [])
      return commit({ kind: 'evaluate' }, matches, accepted)
    }
    const observed = execution.checkpoint().facts
    const events: Extract<StandaloneIntent, { kind: 'observe' }>['event'][] = []
    for (const t of triggers) {
      if ((t.type !== 'action' && t.type !== 'clinical-action') || t.actor === 'candidate' || !matches(t)) continue
      if (observed.some(f => t.type === 'action' ? f.kind === 'parameter' && f.parameter === t.parameter
        : f.kind === 'action' && f.actionId === t.actionId)) continue
      events.push(t.type === 'action' ? { kind: 'parameter', parameter: t.parameter }
        : { kind: 'action', actionId: t.actionId })
    }
    // Resolve the whole frame together so observation order cannot beat path priority.
    return commit(events.length === 1 ? { kind: 'observe', event: events[0] }
      : { kind: 'evaluate', observations: events }, matches)
  }
  return { scope, record, visit, commit, evaluate, score: execution.score }
}

export type StandaloneRun<S, T> = ReturnType<typeof standaloneRun<S, T>>

// A transition is uncertain between the durable intent and the committed
// snapshot. Never reissue a clinical action to resolve that uncertainty.
export function markPending(key: string, scope: ScenarioScope, id: string) {
  sessionStorage.setItem(key + ':pending', JSON.stringify({ runId: scope.runId, id }))
}

export function clearPending(key: string) {
  sessionStorage.removeItem(key + ':pending')
}

export function interrupted(key: string, record?: StandaloneRecord) {
  const pending = sessionStorage.getItem(key + ':pending')
  if (!pending) return false
  const marker = JSON.parse(pending)
  return !record || record.scope.runId !== marker.runId || !record.checkpoint.commandIds.includes(marker.id)
}

export function logStage(record: StandaloneRecord, name: string) {
  const receipt = record.receipt
  if (!receipt || fetchStandaloneSessionLogEntries(record.scope.product).some(row => row.details.scenarioCommandId === receipt.id)) return
  const { from, to, intent, visit, time, id } = receipt
  const answerOnly = intent === 'answer' && from === to && !record.checkpoint.complete
  // A media response can be one part of an all-of path. Recording it as
  // a stage entry would imply that the clinical stage was applied twice.
  const mediaOnly = !record.checkpoint.complete && record.checkpoint.media.includes(intent)
  const event = answerOnly ? 'answered' : mediaOnly ? intent : record.checkpoint.complete ? 'completed' : 'stage_committed'
  const label = answerOnly ? 'Answer submitted' : mediaOnly
    ? intent === 'media-ended' ? 'Video finished' : 'Media acknowledged'
    : (from ? from + ' → ' : '') + to
  const log = () => recordSessionLogEvent({
    category: 'scenario', eventType: 'scenario.' + event,
    label: name + ' · ' + label,
    simulationTimeSeconds: time,
    details: { scenarioId: record.scope.definitionId, scenarioCommandId: id, from, to, intent, visit,
      ...(record.scope.mode === 'simulation' ? { runId: record.scope.runId, revision: record.scope.revision } : {}) },
  }).catch(() => undefined)
  if (record.scope.mode === 'simulation' && ['answer', 'media-ended', 'media-acknowledged'].includes(intent)) withSessionLogActor('candidate', log)
  else void log()
}
