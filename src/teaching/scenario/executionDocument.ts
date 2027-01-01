import { isLoppjuSimRuntimeMode, supportsRuntimeMode, type LoppjuSimRuntimeMode } from '../../core/runtimeModes'
import type { SharedScenarioAuthoringDocument, SharedScenarioAuthoringTrigger, SharedScenarioEditorAdapter } from './authoringTypes'
import type { ScenarioProductId } from './products'

export type ExecutionTrigger = SharedScenarioAuthoringTrigger
export type ExecutionDocument = SharedScenarioAuthoringDocument<unknown>

// These are pinned inputs, not values supplied by the learner. In particular,
// a manual Studio path is an instructor choice unless explicitly designated.
export interface ScenarioCapabilities {
  product: ScenarioProductId
  variables: readonly string[]
  metrics: readonly string[]
  monitoring?: readonly string[]
  actions: readonly string[]
  learnerChoices: readonly string[]
}

/** Keep the accepted catalogue and the learner-choice list scoped to this case revision. */
export function scenarioCapabilities<T, S>(adapter: SharedScenarioEditorAdapter<T, S>, actions: readonly string[], learnerChoices: readonly string[]): ScenarioCapabilities {
  return {
    product: adapter.product,
    variables: adapter.actionParameters.map(item => item.id),
    metrics: adapter.conditionMetrics.map(item => item.id),
    actions,
    learnerChoices,
  }
}

export function executionDocument<T, S>(adapter: SharedScenarioEditorAdapter<T, S>, name: string, stored: T) {
  const document = adapter.toDocument(name, stored, { execution: true })
  if (document.product !== adapter.product) throw new Error('Scenario product mismatch.')
  return document
}

export function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function validateTrigger(trigger: ExecutionTrigger, caps: ScenarioCapabilities) {
  if (trigger.type === 'action' || trigger.type === 'clinical-action') {
    const allowed = trigger.type === 'action' ? caps.variables.includes(trigger.parameter)
      : caps.product !== 'mv' && caps.actions.includes(trigger.actionId)
    if (!allowed || !['candidate', 'instructor', 'either'].includes(trigger.actor)) {
      throw new Error('Unsupported scenario action or actor.')
    }
  } else if (trigger.type === 'condition') {
    if (!caps.metrics.includes(trigger.metric) || !Number.isFinite(trigger.value) ||
        !['lt', 'eq', 'gt'].includes(trigger.operator)) throw new Error('Unsupported scenario condition.')
  } else if (trigger.type === 'time') {
    if (!Number.isFinite(trigger.seconds) || trigger.seconds < 0) throw new Error('Invalid scenario time.')
  } else if (!['manual', 'media-ended', 'media-acknowledged', 'question-any', 'question-correct'].includes(trigger.type)) {
    throw new Error('Unknown scenario trigger.')
  }
}

/** Validate before product conversion: MV would otherwise translate an EDUMON action to manual. */
export function prepareScenario(input: ExecutionDocument, caps: ScenarioCapabilities, mode: LoppjuSimRuntimeMode) {
  if (input.schemaVersion !== 1 || input.product !== caps.product || !['mv', 'anaesth', 'icu'].includes(caps.product) ||
      !isLoppjuSimRuntimeMode(mode) || input.supportedModes?.some(m => !isLoppjuSimRuntimeMode(m)) ||
      !supportsRuntimeMode(input.supportedModes, mode)) throw new Error('Unsupported scenario product, schema or mode.')
  const document = structuredClone(input)
  const stages = new Set<string>()
  for (const stage of document.stages) {
    if (!validId(stage.id) || stages.has(stage.id)) throw new Error('Invalid scenario stage ID.')
    stages.add(stage.id)
    if (stage.appliedVariableIds?.some(id => !caps.variables.includes(id) && !caps.monitoring?.includes(id)) ||
        Object.keys(stage.transitionOverrides ?? {}).some(id => !caps.variables.includes(id))) {
      throw new Error('Unsupported scenario variable.')
    }
    if (caps.product !== 'anaesth' && stage.snapshot && typeof stage.snapshot === 'object' &&
        'monitoring' in stage.snapshot && stage.snapshot.monitoring != null) {
      throw new Error('Unsupported scenario monitoring.')
    }
    if (stage.kind === 'question') {
      const ids = stage.question?.options.map(option => option.id)
      if (!stage.question || !['mcq', 'poll'].includes(stage.question.kind) || !ids?.length || !ids.every(validId) || new Set(ids).size !== ids.length) throw new Error('Invalid question options.')
    }
    if (stage.kind === 'media' && (!stage.media || !validId(stage.media.storagePath) || !['video', 'image'].includes(stage.media.mediaKind))) throw new Error('Missing scenario media.')
    if ((stage.kind !== 'question' && stage.question) || (stage.kind !== 'media' && stage.media)) throw new Error('Ambiguous stage content.')
    if (!['state', 'media', 'question'].includes(stage.kind)) throw new Error('Invalid stage kind.')
    stage.triggers.forEach(t => validateTrigger(t, caps))
  }
  if (!stages.size) throw new Error('Empty scenario.')
  const paths = new Set<string>()
  document.branches = document.branches.filter(branch => branch.enabled !== false)
  for (const branch of document.branches) {
    // Older EDUMON branches can be global. An empty source denotes that scope.
    if (!validId(branch.id) || paths.has(branch.id) || (branch.fromStageId !== '' && !stages.has(branch.fromStageId)) ||
        !stages.has(branch.toStageId) || !Number.isFinite(branch.priority) || (branch.triggerMode !== 'any' && branch.triggerMode !== 'all')) {
      throw new Error('Invalid scenario path.')
    }
    paths.add(branch.id)
    branch.triggers = branch.triggers?.length ? branch.triggers : [branch.trigger]
    branch.triggers.forEach(trigger => validateTrigger(trigger, caps))
    branch.trigger = branch.triggers[0]
  }
  for (const choice of caps.learnerChoices) {
    const branch = document.branches.find(b => b.id === choice)
    if (branch?.triggers?.length !== 1 || branch.trigger.type !== 'manual' || !branch.fromStageId) {
      throw new Error('Invalid learner choice.')
    }
  }
  return document
}
