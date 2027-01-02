import type { useAnaesthConnection } from '../session-management/useAnaesthConnection'
import type { ScenarioFrame, ScenarioState } from '../session-management/simulationScenario'
import type { ScenarioDefinition } from '../teaching/scenario/domain'
import type { SimulationBinding, StandaloneRecord } from '../teaching/scenario/standalone'
import type { EdumonScenarioSnapshot, EdumonScenarioTrigger } from './scenarioTypes'
import { ANAESTH_SCENARIO_MONITORING_CONTROLS } from './scenarioMonitoring'

type Definition = ScenarioDefinition<EdumonScenarioSnapshot, EdumonScenarioTrigger>

export function bindSimulation(sessionId: string, connection: NonNullable<ReturnType<typeof useAnaesthConnection>>):
  SimulationBinding<EdumonScenarioTrigger> | undefined {
  const { scenario, simulation, simulationScenario } = connection
  const { candidateDisplay, actions } = simulation
  if (simulation.role !== 'instructor' || !actions || !candidateDisplay || connection.generation === undefined) return
  const current = (record: StandaloneRecord) => scenario?.runId === record.scope.runId &&
    scenario.visit === record.checkpoint.visit && scenario.revision === record.revision && Boolean(scenario.view)
  return {
    sessionId, learnerId: candidateDisplay.scope, generation: connection.generation, catalogue: actions.adapter.catalogue,
    ready: connection.ready && !connection.scenarioBusy && candidateDisplay.generation === connection.generation,
    revision: scenario?.revision ?? 0, current,
    response: scenario?.answer ? { kind: 'answer', optionId: scenario.answer } :
      scenario?.mediaResponse ? { kind: scenario.mediaResponse === 'ended' ? 'media-ended' : 'media-acknowledged' } : undefined,
    accepted: trigger => {
      if (trigger.type === 'clinical-action') return (scenario?.actions ?? []).filter(a => a.action === trigger.actionId)
        .map(a => ({ kind: 'action', actionId: a.action, actor: a.actor }))
      if (trigger.type !== 'parameter-change') return []
      return (scenario?.settings ?? []).filter(s => s.path === trigger.snapshotPath)
        .map(s => ({ kind: 'parameter', parameter: trigger.parameterId, actor: s.actor }))
    },
    execute: async id => {
      const definition = actions.definitions.find(d => d.id === id)
      if (!definition) return false
      const command = actions.command(definition, actions.level(id) ?? 1, false)
      // A force must never toggle an already-running treatment off.
      if ((command.op !== 'pulse' && command.op !== 'start') || !actions.adapter.approve(command, 'instructor')) return false
      return simulationScenario.execute(command)
    },
  }
}

export function projectSimulation(definition: Definition, record: StandaloneRecord, state?: ScenarioState): ScenarioFrame {
  const { scope, checkpoint, revision } = record
  const index = definition.stages.findIndex(stage => stage.id === checkpoint.stageId)
  const stage = definition.stages[index]
  const q = stage.content?.kind === 'question' ? stage.content.question : undefined
  const media = stage.content?.kind === 'media' ? stage.content.media : undefined
  const monitoring: NonNullable<ScenarioFrame['monitoring']> = {}
  if (state?.runId !== scope.runId || state.visit !== checkpoint.visit) {
    for (const control of ANAESTH_SCENARIO_MONITORING_CONTROLS) {
      if (stage.appliedVariableIds && !stage.appliedVariableIds.includes(control.id)) continue
      const enabled = stage.snapshot.monitoring?.[control.key]
      if (typeof enabled === 'boolean') monitoring[control.actionId] = enabled
    }
  }
  return {
    scope: scope.learnerId!, generation: scope.generation, runId: scope.runId, visit: checkpoint.visit, revision: revision!,
    monitoring: Object.keys(monitoring).length ? monitoring : undefined,
    view: {
      name: definition.name, stage: stage.name, number: index + 1, total: definition.stages.length,
      complete: checkpoint.complete, mediaAcknowledged: checkpoint.media.includes('media-acknowledged'),
      media: media && { title: media.title, kind: media.mediaKind },
      mediaEnded: media && checkpoint.media.includes('media-ended'),
      question: q && { title: q.title ?? '', body: q.body, options: q.options.map(({ id, text }) => ({ id, text })) },
      answered: checkpoint.answers.find(a => a.stageId === stage.id)?.optionId,
    },
  }
}
