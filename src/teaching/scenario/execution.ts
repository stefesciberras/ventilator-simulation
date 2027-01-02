import type { LoppjuSimRuntimeMode } from '../../core/runtimeModes'
import { recordAnswer, scoreSummary, type Assessment } from '../../session-management/assessment'
import type { ScenarioProductId } from './products'
import { prepareScenario, validId, type ExecutionDocument, type ExecutionTrigger, type ScenarioCapabilities } from './executionDocument'
import { resolveTeachingScenarioTransition } from './resolveTransition'

// Construct only from the verified local account, session or assignment.
// The logical run ID survives reconnect; generation changes on reset/replacement.
export interface ScenarioScope {
  mode: LoppjuSimRuntimeMode
  product: ScenarioProductId
  definitionId: string
  revision: string
  runId: string
  sessionId: string
  generation: number
  instructorId: string | null
  learnerId: string | null
}

type Role = 'instructor' | 'candidate'
type Observation = { kind: 'parameter'; parameter: string } | { kind: 'action'; actionId: string }
export type ScenarioIntent =
  | { kind: 'start' | 'finish' | 'media-ended' | 'media-acknowledged' }
  | { kind: 'evaluate'; observations?: Observation[] }
  | { kind: 'observe'; event: Observation }
  | { kind: 'answer'; optionId: string }
  | { kind: 'choose'; pathId: string }
  | { kind: 'override'; stageId: string }
  | { kind: 'force'; pathId: string | null; actionId: string }

export type ScenarioCommand = ScenarioIntent & { key: string; sequence: number; visit: number; id: string }
type Answer = { stageId: string; optionId: string }
export type Fact = Observation & { actor: Role }

function sameFact(left: Fact, right: Fact) {
  if (left.actor !== right.actor) return false
  return left.kind === 'action' ? right.kind === 'action' && left.actionId === right.actionId
    : right.kind === 'parameter' && left.parameter === right.parameter
}

export interface ScenarioCheckpoint {
  version: 1
  key: string
  visit: number
  stageId: string | null
  complete: boolean
  commandIds: string[]
  facts: Fact[]
  media: string[]
  answers: Answer[]
}

type AutomaticTrigger = Extract<ExecutionTrigger, { type: 'time' | 'condition' }>
type Stage = ExecutionDocument['stages'][number]

function scopeKey(scope: ScenarioScope) {
  const { mode, product, definitionId, revision, runId, sessionId, generation, instructorId, learnerId } = scope
  if (![definitionId, revision, runId, sessionId].every(validId) || !Number.isSafeInteger(generation) || generation < 0 ||
      (mode === 'self-directed' ? instructorId !== null : !validId(instructorId)) ||
      (mode === 'standalone' ? learnerId !== null : !validId(learnerId)) || instructorId === learnerId) {
    throw new Error('Invalid scenario scope.')
  }
  return JSON.stringify([mode, product, definitionId, revision, runId, sessionId, generation, instructorId, learnerId])
}

function answerFor(stage: Stage, answers: Answer[]) {
  return answers.find(a => a.stageId === stage.id)
}

function assessment(document: ExecutionDocument, answers: Answer[]) {
  let score: Assessment = new Map()
  document.stages.forEach((stage, index) => {
    const answer = answerFor(stage, answers)
    if (answer && stage.question) {
      score = recordAnswer(score, index + 1, stage.question, answer.optionId === stage.question.correctOptionId)
    }
  })
  return scoreSummary(score)
}

function supportedObservation(event: Observation, caps: ScenarioCapabilities) {
  if (event?.kind === 'parameter') return caps.variables.includes(event.parameter)
  return event?.kind === 'action' && caps.product !== 'mv' && caps.actions.includes(event.actionId)
}

function matchesFact(trigger: ExecutionTrigger, fact: Fact) {
  if (trigger.type !== 'action' && trigger.type !== 'clinical-action') return false
  if (trigger.actor !== 'either' && trigger.actor !== fact.actor) return false
  return trigger.type === 'action' ? fact.kind === 'parameter' && fact.parameter === trigger.parameter
    : fact.kind === 'action' && fact.actionId === trigger.actionId
}

function restore(document: ExecutionDocument, key: string, caps: ScenarioCapabilities, mode: LoppjuSimRuntimeMode, saved?: ScenarioCheckpoint): ScenarioCheckpoint {
  if (saved === undefined) return { version: 1, key, visit: 0, stageId: null, complete: false, commandIds: [], facts: [], media: [], answers: [] }
  if (!saved || !Array.isArray(saved.commandIds) || !Array.isArray(saved.facts) ||
      !Array.isArray(saved.media) || !Array.isArray(saved.answers)) throw new Error('Invalid scenario checkpoint.')
  const { version, visit, stageId, commandIds, answers, complete, facts, media } = saved
  const allowedActors = mode === 'standalone' ? ['instructor'] : mode === 'self-directed' ? ['candidate'] : ['instructor', 'candidate']
  const stage = document.stages.find(s => s.id === stageId)
  if (version !== 1 || saved.key !== key || !Number.isSafeInteger(visit) || visit < 0 || visit > commandIds.length ||
      typeof complete !== 'boolean' ||
      facts.some(f => !supportedObservation(f, caps) || !allowedActors.includes(f.actor)) ||
      media.some(m => stage?.kind !== 'media' || (m === 'media-ended' && stage.media?.mediaKind !== 'video') ||
        !['media-ended', 'media-acknowledged'].includes(m)) ||
      new Set(media).size !== media.length || (!visit && (answers.length || facts.length)) ||
      !commandIds.every(validId) || new Set(commandIds).size !== commandIds.length ||
      (visit === 0 ? stageId !== null || commandIds.length !== 0 || complete : !stage) ||
      answers.some(a => !a || !document.stages.find(s => s.id === a.stageId)?.question?.options.some(o => o.id === a.optionId)) ||
      new Set(answers.map(a => a.stageId)).size !== answers.length ||
      (complete && stage?.kind === 'question' && !answerFor(stage, answers))) {
    throw new Error('Invalid scenario checkpoint.')
  }
  return structuredClone(saved)
}

/**
 * One writer per run. actorId and observations must come from the verified
 * session/action boundary, not the command body. No transport, UI, storage or
 * clinical side effects. A committed entry is a one-shot instruction, not a
 * recovery payload. Only the checkpoint is restored.
 */
export function createScenarioExecution(
  scope: ScenarioScope, source: ExecutionDocument, capabilities: ScenarioCapabilities, saved?: ScenarioCheckpoint,
) {
  const key = scopeKey(scope)
  const { mode, instructorId, learnerId } = scope
  const caps = structuredClone(capabilities)
  const document = prepareScenario(source, caps, mode)
  if (document.product !== scope.product) throw new Error('Scenario scope product mismatch.')
  let current = restore(document, key, caps, mode, saved)
  const checkpoint = () => structuredClone(current)
  const score = () => assessment(document, current.answers)

  function commit(actorId: string, command: ScenarioCommand, automatic?: (trigger: AutomaticTrigger) => boolean, accepted: readonly Fact[] = []) {
    const role: Role | null = actorId === instructorId ? 'instructor' : actorId === learnerId ? 'candidate' : null
    if (!command || !role || !validId(actorId) || current.complete || command.key !== key || command.visit !== current.visit ||
        command.sequence !== current.commandIds.length + 1 || !validId(command.id) || current.commandIds.includes(command.id)) return null

    const instructor = role === 'instructor'
    const writer = mode === 'simulation' || mode === 'standalone' ? instructor : !instructor
    const previous = current
    const next = structuredClone(previous)
    const index = document.stages.findIndex(s => s.id === current.stageId)
    const stage = document.stages[index]
    let target: string | undefined
    let executeActionId: string | undefined
    let evaluate = false

    // Only the verified writer can fold a frame of already accepted product
    // events into the decision. This argument is never part of a wire command.
    if (accepted.length) {
      if (!writer || mode !== 'simulation' || command.kind !== 'evaluate') return null
      for (const fact of accepted) {
        if (!supportedObservation(fact, caps) || !['candidate', 'instructor'].includes(fact.actor)) return null
        if (!next.facts.some(f => sameFact(f, fact))) next.facts.push(fact)
      }
    }
    if (command.kind === 'start') {
      if (!writer || stage) return null
      target = document.stages[0].id
    } else {
      if (!stage) return null
      const paths = document.branches.filter(b => !b.fromStageId || b.fromStageId === stage.id)
      switch (command.kind) {
        case 'override':
          if (!instructor || !document.stages.some(s => s.id === command.stageId)) return null
          target = command.stageId
          break
        case 'force': {
          if (command.pathId === null && mode !== 'standalone' && mode !== 'simulation') return null
          const path = paths.find(b => b.id === command.pathId)
          const triggers = command.pathId === null ? stage.triggers : path?.triggers
          const destination = command.pathId === null ? document.stages[index + 1]?.id : path?.toStageId
          if (!instructor || !destination || !triggers?.some(t => t.type === 'clinical-action' && t.actionId === command.actionId)) return null
          executeActionId = command.actionId
          target = destination
          break
        }
        case 'choose': {
          const path = paths.find(b => b.id === command.pathId)
          if (!path || path.triggers?.length !== 1 || path.trigger.type !== 'manual' ||
              (!instructor && (mode === 'simulation' || !caps.learnerChoices.includes(path.id)))) return null
          target = path.toStageId
          break
        }
        case 'finish':
          if (!writer || (mode !== 'standalone' && index !== document.stages.length - 1) || paths.length ||
              stage.triggers.some(t => t.type !== 'manual') || (stage.kind === 'media' && !next.media.length)) return null
          next.complete = true
          break
        case 'answer':
          if ((instructor && mode !== 'standalone') || stage.kind !== 'question' || answerFor(stage, next.answers) ||
              !stage.question?.options.some(o => o.id === command.optionId)) return null
          next.answers.push({ stageId: stage.id, optionId: command.optionId })
          evaluate = true
          break
        case 'observe': {
          const event = command.event
          if (!supportedObservation(event, caps)) return null
          // Already applied by the product. Never return an execution effect.
          const fact: Fact = event.kind === 'action' ? { kind: 'action', actionId: event.actionId, actor: role }
            : { kind: 'parameter', parameter: event.parameter, actor: role }
          if (!next.facts.some(f => sameFact(f, fact))) next.facts.push(fact)
          evaluate = true
          break
        }
        case 'media-ended':
        case 'media-acknowledged':
          if (stage.kind !== 'media' || (command.kind === 'media-ended' && stage.media?.mediaKind !== 'video') ||
              (instructor && mode !== 'standalone') || next.media.includes(command.kind)) return null
          next.media.push(command.kind)
          evaluate = true
          break
        case 'evaluate':
          if (!writer) return null
          if (command.observations?.length) {
            if (mode !== 'standalone') return null
            for (const event of command.observations) {
              if (!supportedObservation(event, caps)) return null
              const fact: Fact = { ...event, actor: role }
              if (!next.facts.some(f => sameFact(f, fact))) next.facts.push(fact)
            }
          }
          evaluate = true
          break
        default: return null
      }
      const answer = answerFor(stage, next.answers)
      if (stage.kind === 'question' && !answer && command.kind !== 'override' && command.kind !== 'observe') return null
      if (evaluate && (stage.kind !== 'question' || answer)) {
        const resolution = resolveTeachingScenarioTransition({
          stageTriggers: stage.triggers, branches: paths,
          triggerMatches: t => {
            if (t.type === 'question-any') return !!answer
            if (t.type === 'question-correct') return !!answer && stage.question?.kind === 'mcq' && answer.optionId === stage.question.correctOptionId
            if (t.type === 'media-ended' || t.type === 'media-acknowledged') return next.media.includes(t.type)
            if (t.type === 'time' || t.type === 'condition') return automatic?.(t) === true
            return next.facts.some(f => matchesFact(t, f))
          },
        })
        if (resolution?.kind === 'branch') target = resolution.toStageId
        if (resolution?.kind === 'advance') target = document.stages[index + 1]?.id
        if (!target && (index === document.stages.length - 1 || (mode === 'standalone' && !stage.triggers.length)) && !paths.length &&
            (resolution?.kind === 'advance' || command.kind === 'answer')) next.complete = true
        if (!target && !next.complete && command.kind === 'evaluate' && !command.observations?.length && next.facts.length === previous.facts.length) return null
      }
    }
    // A product matcher must not overwrite a newer decision if it re-enters commit.
    if (current !== previous) return null
    if (target) {
      next.stageId = target
      next.visit++
      next.facts = []
      next.media = []
    }
    next.commandIds.push(command.id)
    current = next
    return {
      key, sequence: command.sequence, id: command.id, actor: role, actorId, intent: command.kind,
      from: stage?.id ?? null, to: current.stageId, visit: current.visit, complete: current.complete,
      entry: target ? structuredClone(document.stages.find(s => s.id === target)!) : null,
      executeActionId,
    }
  }
  return { key, checkpoint, score, commit }
}
