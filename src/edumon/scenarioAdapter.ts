import { activateAction, applyAcceptedAction } from '../edusim/actions/ActionRuntime'
import type { MonitorMeasurements } from './types'
import { resolveEdusimActionDefinition, type EdusimActionEnvironment } from './actionLibrary'
import type { EdumonScenarioMetric, EdumonScenarioSnapshot, EdumonScenarioTrigger } from './scenarioTypes'
import type {
  TeachingScenarioRuntimeAdapter,
  TeachingScenarioStageContext,
} from '../teaching/scenario/runtimeCore'

export interface EdumonScenarioRuntimeContext {
  simulationTime: number
  standalone?: boolean
  drugs?: ReturnType<typeof import('../edusim/actions/localDrugCheckpoint').captureLocalDrugs>
  events?: ReturnType<typeof import('./scenarioEvents').captureScenarioEvents>
  visibility?: ReturnType<typeof import('./monitorVisibility').readMonitorVisibility>
  transitionOrigin?: { from: EdumonScenarioSnapshot['patient']; start: number }
  manualRamp?: import('../core/transitionRecovery.mjs').RampOrigin<EdumonScenarioSnapshot['patient']>
  state: EdumonScenarioSnapshot
  measurements: MonitorMeasurements
  questionAnswered?: boolean
  questionCorrect?: boolean
  mediaEnded?: boolean
  mediaAcknowledged?: boolean
  stageBaselinePatient?: EdumonScenarioSnapshot['patient']
  actionEvents?: Array<{ sourceId: string; actor: 'candidate' | 'instructor'; actionId: string; sequence: number }>
  actionBaselines?: Record<string, number>
}

function numericMetric(context: EdumonScenarioRuntimeContext, metric: EdumonScenarioMetric): number | null {
  const { state, measurements } = context
  if (metric === 'heartRate') return measurements.heartRate
  if (metric === 'systolicPressure') return measurements.systolicPressure
  if (metric === 'diastolicPressure') return measurements.diastolicPressure
  if (metric === 'meanPressure') return measurements.meanPressure
  if (metric === 'pulsePressure') {
    if (measurements.systolicPressure == null || measurements.diastolicPressure == null) return null
    return measurements.systolicPressure - measurements.diastolicPressure
  }
  if (metric === 'spo2') return measurements.spo2
  if (metric === 'peripheralPerfusion') return state.patient.peripheralPerfusion
  if (metric === 'totalRespiratoryRate') {
    const rate = state.patient.respiratory?.respiratoryRate
    return typeof rate === 'number' && Number.isFinite(rate) ? rate : null
  }
  return null
}

function conditionMatches(actual: number, operator: 'lt' | 'eq' | 'gt', target: number) {
  if (operator === 'lt') return actual < target
  if (operator === 'gt') return actual > target
  const tolerance = Math.max(0.1, Math.abs(target) * 0.005)
  return Math.abs(actual - target) <= tolerance
}

function changed(a: unknown, b: unknown) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) > 1e-6
  return a !== b
}

function readSnapshotPath(snapshot: unknown, path: string): unknown {
  let current = snapshot
  for (const part of path.split('.')) {
    if (!current || typeof current !== 'object') return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

function currentActionEnvironment(): EdusimActionEnvironment {
  if (typeof window !== 'undefined' && window.location.pathname.startsWith('/edumon/icu')) return 'edumon-icu'
  return 'edumon-ana'
}

/** Product adapter for the shared EDUSIM scenario sequencer. */
export function createEdumonScenarioRuntimeAdapter(
  applySnapshot: (
    snapshot: EdumonScenarioSnapshot,
    stage: TeachingScenarioStageContext<EdumonScenarioSnapshot, EdumonScenarioTrigger>,
  ) => void | Promise<void>,
): TeachingScenarioRuntimeAdapter<EdumonScenarioSnapshot, EdumonScenarioTrigger, EdumonScenarioRuntimeContext> {
  return {
    applyStage: applySnapshot,
    forceTrigger: async (trigger, context, stage) => {
      // Executable Drugs / Events must go through the exact same ActionRuntime
      // path as the normal ACTIONS control so physiology and event logging are
      // identical. Other trigger types are observational and need no domain
      // mutation before the core performs the forced transition.
      if (trigger.type !== 'clinical-action') return
      const definition = await resolveEdusimActionDefinition(trigger.actionId, currentActionEnvironment())
      if (!definition) throw new Error(`Action ${trigger.actionId} is not available in the local action library.`)
      if (stage.stillCurrent && !stage.stillCurrent()) return
      if (stage.commandId) {
        applyAcceptedAction(stage.commandId, context.simulationTime, false, () => activateAction(definition, context.simulationTime))
      } else activateAction(definition, context.simulationTime)
    },
    triggerMatches: (trigger, context, stage) => {
      if (trigger.type === 'manual') return false
      if (trigger.type === 'question-any') return context.questionAnswered === true
      if (trigger.type === 'question-correct') return context.questionAnswered === true && context.questionCorrect === true
      if (trigger.type === 'media-ended') return context.mediaEnded === true
      if (trigger.type === 'media-acknowledged') return context.mediaAcknowledged === true
      if (trigger.type === 'time') return context.simulationTime - stage.stageStartedSimulationTime >= Math.max(0, trigger.seconds)
      if (trigger.type === 'condition') {
        const actual = numericMetric(context, trigger.metric)
        return actual != null && Number.isFinite(actual) && conditionMatches(actual, trigger.operator, trigger.value)
      }
      if (trigger.type === 'clinical-action') {
        const actor = trigger.actor ?? 'either'
        return (context.actionEvents ?? []).some((event) =>
          event.actionId === trigger.actionId
          && event.sequence > (context.actionBaselines?.[event.sourceId] ?? 0)
          && (actor === 'either' || event.actor === actor),
        )
      }
      if (trigger.type === 'parameter-change') {
        return changed(
          readSnapshotPath(context.state, trigger.snapshotPath),
          readSnapshotPath(stage.stage.snapshot, trigger.snapshotPath),
        )
      }
      const baseline = context.stageBaselinePatient ?? stage.stage.snapshot.patient
      return changed(context.state.patient[trigger.parameter], baseline[trigger.parameter])
    },
  }
}
