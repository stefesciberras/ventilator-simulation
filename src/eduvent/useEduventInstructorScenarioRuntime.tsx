import { validStageOrigin, type MvTransitionState, type MvStageRecovery } from './transitionRecovery'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SessionRole } from '../session/useTeachingSession'
import type { SessionMemberRow } from '../session/supabase'
import type { PatientSettings, VentilatorSettings } from '../simulation/types'
import type { PhysiologicalMeasurements } from '../physiologyMeasurements'
import {
  applyDynamicStage,
  dynamicStageTriggers,
  type DynamicScenarioActionId,
  type DynamicScenarioMetric,
  type DynamicScenarioStage,
  type DynamicScenarioTrigger,
  type InstructorPresetRow,
  type InstructorScenarioSnapshot,
} from '../instructorAccount'
import { executionDocument, scenarioCapabilities } from '../teaching/scenario/executionDocument'
import { createRuntimeAwareVentilatorAuthoringAdapter } from '../scenario-builder/modules/ventilator/runtimeModeAuthoringAdapter'
import { useSharedSelfDirectedScenario } from '../teaching/scenario/useSharedSelfDirectedScenario'
import { releaseSessionCaseMedia } from '../caseMedia'
import { eduventTeachingHost, useTeachingPrompts } from '../teaching'
import { useTeachingMediaPresentation } from '../teaching/TeachingMediaPresentation'
import { SharedScenarioRuntimePanel, type SharedScenarioBranchAction } from '../teaching/scenario/SharedScenarioRuntimePanel'
import {
  useTeachingScenarioRuntime,
  type TeachingScenarioBranch,
  type TeachingScenarioDefinition,
  type TeachingScenarioRuntimeAdapter,
  type TeachingScenarioStageContent,
} from '../teaching/scenario/runtimeCore'

export interface EduventDynamicScenarioDiagnosticContext {
  scenarioId: string
  scenarioName: string
  description: string
  schemaVersion: number | null
  stageIndex: number
  stageName: string
  stageStartedAtSeconds: number
  triggers: DynamicScenarioTrigger[]
  scenario: InstructorScenarioSnapshot
}

interface RuntimeContext {
  current: InstructorScenarioSnapshot
  paused?: boolean
  speed?: number
  transitionState?: MvTransitionState
  measurements: PhysiologicalMeasurements
  members: SessionMemberRow[]
  simulationTime: number
  localAction: { action: DynamicScenarioActionId; sequence: number } | null
  questionAnswered: boolean
  questionCorrect: boolean
  mediaEnded: boolean
  mediaAcknowledged: boolean
}

function branchTriggers(branch: TeachingScenarioBranch<DynamicScenarioTrigger>): DynamicScenarioTrigger[] {
  return branch.triggers?.length ? branch.triggers : [branch.trigger]
}

function metricValue(measurements: PhysiologicalMeasurements, metric: DynamicScenarioMetric): number | null {
  const mapping: Record<DynamicScenarioMetric, number | null> = {
    peakPressure: measurements.peakPressure,
    plateauPressure: measurements.plateauPressure,
    meanPressure: measurements.meanPressure,
    totalPeep: measurements.measuredPeep,
    autoPeep: measurements.autoPeep,
    expiredTidalVolume: measurements.expiredTidalVolume,
    totalRespiratoryRate: measurements.totalRespiratoryRate,
    actualMinuteVentilation: measurements.actualMinuteVentilation,
    alveolarMinuteVentilation: measurements.alveolarMinuteVentilation,
    endTidalCO2: measurements.endTidalCO2,
    oxygenSaturation: measurements.oxygenSaturation,
    drivingPressure: measurements.drivingPressure,
  }
  const value = mapping[metric]
  return value != null && Number.isFinite(value) ? value : null
}

function conditionMatches(actual: number, operator: 'lt' | 'eq' | 'gt', target: number) {
  if (operator === 'lt') return actual < target
  if (operator === 'gt') return actual > target
  return Math.abs(actual - target) <= Math.max(0.1, Math.abs(target) * 0.005)
}

function settingChanged(a: unknown, b: unknown) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) > 1e-6
  return a !== b
}

function transitionDuration(stage: DynamicScenarioStage, group: 'ventilator' | 'patient', parameter: string) {
  const overrides = stage.transitionOverrides?.[group] as Record<string, { mode: 'immediate' } | { mode: 'linear'; durationSeconds: number }> | undefined
  const policy = overrides?.[parameter] ?? stage.transition ?? { mode: 'immediate' as const }
  return policy.mode === 'linear' ? Math.max(0, policy.durationSeconds) : 0
}

function contentFor(stage: DynamicScenarioStage, mediaUrl?: string | null): TeachingScenarioStageContent {
  const type = stage.stageType ?? 'controls'
  if (type === 'media' && stage.media) return { kind: 'media', media: { ...stage.media, storagePath: mediaUrl ?? stage.media.storagePath } }
  if (type === 'question' && stage.question) return { kind: 'question', question: stage.question }
  return { kind: 'state' }
}

function definitionFor(preset: InstructorPresetRow): TeachingScenarioDefinition<DynamicScenarioStage, DynamicScenarioTrigger> {
  const stages = preset.scenario.stages ?? []
  const pathDriven = (preset.scenario.schemaVersion ?? 0) >= 9
  return {
    id: preset.id,
    name: preset.name,
    description: preset.scenario.description,
    revision: preset.updated_at,
    schemaVersion: preset.scenario.schemaVersion,
    supportedModes: (preset.scenario as InstructorScenarioSnapshot & { supportedModes?: TeachingScenarioDefinition<DynamicScenarioStage, DynamicScenarioTrigger>['supportedModes'] }).supportedModes,
    stages: stages.map((stage, index) => ({
      id: stage.id ?? `${preset.id}:stage:${index}`,
      name: stage.name || `Stage ${index + 1}`,
      snapshot: stage,
      triggers: pathDriven ? [] : dynamicStageTriggers(stage),
      notes: stage.comment,
      content: contentFor(stage),
    })),
    branches: (preset.scenario.branches ?? []).map((branch, index) => ({ ...branch, id: branch.id ?? `${preset.id}:branch:${index}` })),
  }
}

function presetForRestoredDefinition(
  definition: TeachingScenarioDefinition<DynamicScenarioStage, DynamicScenarioTrigger>,
): InstructorPresetRow | null {
  const firstStageSnapshot = definition.stages[0]?.snapshot?.snapshot
  if (!firstStageSnapshot) return null

  const branches = (definition.branches ?? []).flatMap((branch, index) => {
    if (!branch.fromStageId) return []
    return [{
      id: branch.id ?? `${definition.id}:branch:${index}`,
      fromStageId: branch.fromStageId,
      toStageId: branch.toStageId,
      trigger: branch.trigger,
      triggers: branch.triggers,
      triggerMode: branch.triggerMode,
      priority: branch.priority ?? index,
      label: branch.label,
      enabled: branch.enabled,
    }]
  })

  const inferredSchemaVersion = firstStageSnapshot.schemaVersion
    ?? (branches.length > 0 ? 9 : undefined)

  return {
    id: definition.id,
    instructor_id: '',
    name: definition.name,
    scenario: {
      ...firstStageSnapshot,
      schemaVersion: definition.schemaVersion ?? inferredSchemaVersion,
      kind: 'dynamic',
      description: definition.description ?? firstStageSnapshot.description,
      stages: definition.stages.map((stage) => stage.snapshot),
      branches,
    },
    created_at: '',
    updated_at: '',
  }
}

export interface EduventScenarioRuntimeOptions {
  role: SessionRole
  instructorId: string | null
  checking: boolean
  paused: boolean
  setPaused: (value: boolean) => void
  speed?: number
  setSpeed?: (value: number) => void
  sessionId: string | null
  currentScenario: InstructorScenarioSnapshot
  sessionAlarms: ReturnType<typeof import('../configuration/useSessionAlarms').useSessionAlarms<'mv'>>
  readTransition: () => MvTransitionState
  onLoadScenario: (scenario: InstructorScenarioSnapshot, options?: { pauseSimulation?: boolean; resetScenarioClock?: boolean; stageTransition?: DynamicScenarioStage; recovery?: MvStageRecovery }) => void
  physiologyMeasurements: PhysiologicalMeasurements
  scenarioElapsedSeconds: number
  sessionMembers: SessionMemberRow[]
  runtimeHost: HTMLElement | null
  onStartInstructorSession: (scenario?: InstructorScenarioSnapshot) => Promise<void>
  onDynamicScenarioStarted?: () => void
  onScenarioDiagnosticChange?: (context: EduventDynamicScenarioDiagnosticContext | null) => void
  scenarioActionEvent?: { action: DynamicScenarioActionId; sequence: number } | null
}

export function useEduventInstructorScenarioRuntime(options: EduventScenarioRuntimeOptions) {
  const currentRef = useRef(options.currentScenario)
  currentRef.current = options.currentScenario
  const membersRef = useRef(options.sessionMembers)
  membersRef.current = options.sessionMembers
  const selfDirectedRef = useRef(false)
  const localActionBaselineRef = useRef(0)
  const candidateActionBaselineRef = useRef(new Map<string, number>())
  const ventInstructorBaselineRef = useRef<VentilatorSettings | null>(null)
  const ventCandidateBaselineRef = useRef(new Map<string, VentilatorSettings>())
  const patientInstructorBaselineRef = useRef<PatientSettings | null>(null)
  const patientCandidateBaselineRef = useRef(new Map<string, PatientSettings>())
  const [activePreset, setActivePreset] = useState<InstructorPresetRow | null>(null)
  const [questionState, setQuestionState] = useState({ answered: false, correct: false })
  const [mediaState, setMediaState] = useState({ ended: false, acknowledged: false })
  const prompts = useTeachingPrompts(options.role, options.sessionId, eduventTeachingHost)
  const mediaPresentation = useTeachingMediaPresentation(options.role, options.sessionId)

  const adapter = useMemo<TeachingScenarioRuntimeAdapter<DynamicScenarioStage, DynamicScenarioTrigger, RuntimeContext>>(() => ({
    applyStage: async (stage, context) => {
      const saved = context.recovery
      const previous = saved?.state as RuntimeContext | undefined
      const origin = previous?.transitionState?.stage
      const recovery = saved && validStageOrigin(origin, saved.simulationTime)
        ? { stage: origin, time: saved.simulationTime }
        : saved && previous?.transitionState?.manual
          ? { manual: previous.transitionState.manual, time: saved.simulationTime } : undefined
      const authored = recovery?.stage ? context.scenario.stages[context.stageIndex].snapshot : stage
      if (saved && previous?.paused !== undefined) options.setPaused(previous.paused)
      if (saved && previous?.speed !== undefined) options.setSpeed?.(previous.speed)
      const next = applyDynamicStage(recovery?.stage && previous ? previous.current : currentRef.current, authored)
      options.onLoadScenario(next, {
        pauseSimulation: false,
        resetScenarioClock: context.stageIndex === 0 && !saved,
        stageTransition: context.stageIndex > 0 && !recovery?.manual ? authored : undefined,
        recovery: recovery ?? (saved && previous?.paused !== undefined ? { time: saved.simulationTime } : undefined),
      })
      if (context.checkpoint) context.checkpoint({
        current: next, paused: options.paused, speed: options.speed, transitionState: options.readTransition(),
      })
      ventInstructorBaselineRef.current = { ...next.ventilator }
      patientInstructorBaselineRef.current = { ...next.patient }
      ventCandidateBaselineRef.current = new Map(membersRef.current.filter((member) => member.role === 'candidate').flatMap((member) => {
        const settings = member.ventilator_settings as Partial<VentilatorSettings>
        return settings && Object.keys(settings).length ? [[member.id, { ...settings } as VentilatorSettings] as const] : []
      }))
      patientCandidateBaselineRef.current = new Map(membersRef.current.filter((member) => member.role === 'candidate').flatMap((member) => {
        const settings = member.patient_settings as Partial<PatientSettings>
        return settings && Object.keys(settings).length ? [[member.id, { ...settings } as PatientSettings] as const] : []
      }))
      localActionBaselineRef.current = options.scenarioActionEvent?.sequence ?? 0
      candidateActionBaselineRef.current = new Map(membersRef.current.filter((member) => member.role === 'candidate').map((member) => [member.id, member.scenario_action_revision ?? 0]))
    },
    triggerMatches: (trigger, ctx, stageContext) => {
      const stage = stageContext.stage.snapshot
      const selfDirected = selfDirectedRef.current
      if (trigger.type === 'manual') return false
      if (trigger.type === 'time') return ctx.simulationTime - stageContext.stageStartedSimulationTime >= Math.max(1, trigger.seconds)
      if (trigger.type === 'condition') {
        const actual = metricValue(ctx.measurements, trigger.metric)
        return actual != null && conditionMatches(actual, trigger.operator, trigger.value)
      }
      if (trigger.type === 'question-any') return selfDirected ? ctx.questionAnswered : (ctx.questionAnswered || prompts.responses.length > 0)
      if (trigger.type === 'media-ended') return ctx.mediaEnded
      if (trigger.type === 'media-acknowledged') return ctx.mediaAcknowledged
      if (trigger.type === 'question-correct') {
        if (selfDirected) return ctx.questionCorrect
        return ctx.questionCorrect || Boolean(stage.question?.correctOptionId && prompts.responses.some((response) => response.option_id === stage.question?.correctOptionId))
      }
      if (trigger.type === 'device-action') {
        const localActionMatches = Boolean(ctx.localAction && ctx.localAction.sequence > localActionBaselineRef.current && ctx.localAction.action === trigger.action)
        if (selfDirected) return (trigger.actor === 'candidate' || trigger.actor === 'either') && localActionMatches
        if ((trigger.actor === 'instructor' || trigger.actor === 'either') && localActionMatches) return true
        if (trigger.actor === 'candidate' || trigger.actor === 'either') {
          return ctx.members.some((member) => member.role === 'candidate' && (member.scenario_action_revision ?? 0) > (candidateActionBaselineRef.current.get(member.id) ?? 0) && member.last_scenario_action === trigger.action)
        }
        return false
      }

      const group = trigger.type === 'patient-change' ? 'patient' : 'ventilator'
      const parameter = trigger.parameter as string
      if (ctx.simulationTime - stageContext.stageStartedSimulationTime < transitionDuration(stage, group, parameter)) return false

      if (group === 'patient') {
        const key = trigger.parameter as keyof PatientSettings
        const localBaseline = patientInstructorBaselineRef.current
        const localChanged = Boolean(localBaseline && settingChanged(ctx.current.patient[key], localBaseline[key]))
        if (selfDirected) return (trigger.actor === 'candidate' || trigger.actor === 'either') && localChanged
        if ((trigger.actor === 'instructor' || trigger.actor === 'either') && localChanged) return true
        if (trigger.actor === 'candidate' || trigger.actor === 'either') {
          return ctx.members.some((member) => {
            if (member.role !== 'candidate') return false
            const baseline = patientCandidateBaselineRef.current.get(member.id)
            const settings = member.patient_settings as Partial<PatientSettings>
            return Boolean(baseline && settings && key in settings && settingChanged(settings[key], baseline[key]))
          })
        }
        return false
      }

      const key = trigger.parameter as keyof VentilatorSettings
      const localBaseline = ventInstructorBaselineRef.current
      const localChanged = Boolean(localBaseline && settingChanged(ctx.current.ventilator[key], localBaseline[key]))
      if (selfDirected) return (trigger.actor === 'candidate' || trigger.actor === 'either') && localChanged
      if ((trigger.actor === 'instructor' || trigger.actor === 'either') && localChanged) return true
      if (trigger.actor === 'candidate' || trigger.actor === 'either') {
        return ctx.members.some((member) => {
          if (member.role !== 'candidate') return false
          const baseline = ventCandidateBaselineRef.current.get(member.id)
          const settings = member.ventilator_settings as Partial<VentilatorSettings>
          return Boolean(baseline && settings && key in settings && settingChanged(settings[key], baseline[key]))
        })
      }
      return false
    },
  }), [options.onLoadScenario, options.scenarioActionEvent?.sequence, prompts.responses])

  const standalone = options.role === 'standalone' && !options.sessionId && !new URLSearchParams(location.search).has('assignment') &&
    !new URLSearchParams(location.search).has('session')
  const runtime = useTeachingScenarioRuntime<DynamicScenarioStage, DynamicScenarioTrigger, RuntimeContext>(adapter, true, standalone ? {
    product: 'mv', instructorId: options.instructorId, checking: options.checking,
    prepare: definition => {
      const preset = presetForRestoredDefinition(definition)
      if (!preset) throw new Error('Invalid MV scenario.')
      const studio = createRuntimeAwareVentilatorAuthoringAdapter(preset.scenario)
      // Use the active preset's schema, not the static snapshot's version.
      const source = { ...preset.scenario, supportedModes: definition.supportedModes,
        schemaVersion: definition.schemaVersion ?? (definition.stages.some(s => s.triggers.length) ? 8 : 9) }
      const document = executionDocument(studio, definition.name, source)
      return { document, capabilities: scenarioCapabilities(studio, [], []) }
    },
  } : undefined)
  const currentStageId = runtime.stage?.id
  const pathDriven = (activePreset?.scenario.schemaVersion ?? 0) >= 9
  const finalStage = Boolean(runtime.scenario && runtime.stage && (pathDriven
    ? !(runtime.scenario.branches ?? []).some(branch => branch.enabled !== false && branch.fromStageId === currentStageId)
    : runtime.stageIndex >= runtime.scenario.stages.length - 1))
  const selfDirected = useSharedSelfDirectedScenario<InstructorScenarioSnapshot>({
    product: 'direct',
    enabled: options.role === 'standalone' && runtime.persistenceReady,
    stageIndex: runtime.stageIndex,
    status: runtime.scenario && runtime.stage ? runtime.status : 'idle',
    complete: finalStage,
    onStart: async (run) => {
      const preset: InstructorPresetRow = {
        id: `self-directed:${run.runId}`,
        instructor_id: '',
        name: run.title,
        scenario: run.scenario,
        created_at: '',
        updated_at: '',
      }
      options.sessionAlarms.enter(run.alarmScope, run.alarmDefaults)
      selfDirectedRef.current = true
      setActivePreset(preset)
      if (runtime.status === 'idle') await runtime.start(definitionFor(preset), 0, false)
      options.onDynamicScenarioStarted?.()
    },
    onError: options.onDynamicScenarioStarted,
    onClear: () => {
      if (selfDirectedRef.current) options.sessionAlarms.leave()
      selfDirectedRef.current = false
    },
  })
  const selfDirectedRun = selfDirected.run
  selfDirectedRef.current = selfDirected.active

  useEffect(() => {
    if (activePreset || selfDirectedRun || runtime.status === 'idle' || !runtime.scenario) return
    if (typeof window !== 'undefined' && new URL(window.location.href).searchParams.has('assignment')) return
    const restoredPreset = presetForRestoredDefinition(runtime.scenario)
    if (!restoredPreset) return
    selfDirectedRef.current = false
    setQuestionState({ answered: false, correct: false })
    setMediaState({ ended: false, acknowledged: false })
    setActivePreset(restoredPreset)
  }, [activePreset, selfDirectedRun, runtime.scenario, runtime.status])

  const start = async (preset: InstructorPresetRow, launchOptions?: { createInstructorSession?: boolean }) => {
    const definition = definitionFor(preset)
    if (!definition.stages.length || !options.instructorId || preset.instructor_id !== options.instructorId) return
    setActivePreset(preset)
    if (selfDirectedRef.current) options.sessionAlarms.leave()
    selfDirected.detach()
    selfDirectedRef.current = false
    setQuestionState({ answered: false, correct: false })
    if (options.role === 'standalone' && launchOptions?.createInstructorSession !== false) {
      await options.onStartInstructorSession(applyDynamicStage(options.currentScenario, definition.stages[0].snapshot))
    }
    const local = options.role === 'standalone' && launchOptions?.createInstructorSession === false
    if (!await runtime.start(definition, options.role === 'standalone' ? 0 : options.scenarioElapsedSeconds, local)) {
      setActivePreset(null)
      return
    }
    options.onDynamicScenarioStarted?.()
  }

  useEffect(() => {
    if (runtime.status !== 'running' && !runtime.standalone) return
    void runtime.evaluate({
      current: options.currentScenario,
      paused: runtime.standalone ? options.paused : undefined, speed: runtime.standalone ? options.speed : undefined,
      transitionState: options.readTransition(),
      measurements: options.physiologyMeasurements,
      members: options.sessionMembers,
      simulationTime: options.scenarioElapsedSeconds,
      localAction: options.scenarioActionEvent ?? null,
      questionAnswered: questionState.answered,
      questionCorrect: questionState.correct,
      mediaEnded: mediaState.ended,
      mediaAcknowledged: mediaState.acknowledged,
    }, options.scenarioElapsedSeconds)
  }, [runtime.status, runtime.stageIndex, runtime.standalone?.visit, options.paused, options.speed, options.currentScenario, options.physiologyMeasurements, options.sessionMembers, options.scenarioElapsedSeconds, options.scenarioActionEvent, questionState, mediaState])

  useEffect(() => {
    const stage = runtime.stage?.snapshot
    setQuestionState({ answered: false, correct: false })
    setMediaState({ ended: false, acknowledged: false })
    if (!stage) return
    const type = stage.stageType ?? 'controls'
    if (selfDirectedRun) return
    if (options.role === 'instructor' && options.sessionId) {
      if (type === 'media' && stage.media?.mediaId) {
        void releaseSessionCaseMedia(options.sessionId, stage.media.mediaId)
          .then(() => mediaPresentation.present(stage.media!.mediaId))
          .catch(() => undefined)
      } else if (mediaPresentation.activePresentation) {
        void mediaPresentation.close().catch(() => undefined)
      }
      if (type === 'question' && stage.question) {
        void prompts.presentPrompt({
          kind: stage.question.kind,
          title: stage.question.title ?? '',
          body: stage.question.body,
          options: stage.question.options,
          correctOptionId: stage.question.correctOptionId,
          explanation: stage.question.explanation,
        }).catch(() => undefined)
      } else if (prompts.activePrompt) {
        void prompts.closePrompt().catch(() => undefined)
      }
    }
  }, [runtime.stageIndex, activePreset?.id, selfDirectedRun?.runId, options.role, options.sessionId])

  useEffect(() => {
    if (!options.onScenarioDiagnosticChange) return
    if (!activePreset || !runtime.stage || runtime.status === 'idle') {
      options.onScenarioDiagnosticChange(null)
      return
    }
    options.onScenarioDiagnosticChange({
      scenarioId: activePreset.id,
      scenarioName: activePreset.name,
      description: activePreset.scenario.description ?? '',
      schemaVersion: activePreset.scenario.schemaVersion ?? null,
      stageIndex: runtime.stageIndex,
      stageName: runtime.stage.name,
      stageStartedAtSeconds: runtime.stageStartedSimulationTime,
      triggers: runtime.stage.triggers,
      scenario: activePreset.scenario,
    })
  }, [activePreset, runtime.stageIndex, runtime.stageStartedSimulationTime, runtime.status, options.onScenarioDiagnosticChange])

  useEffect(() => () => options.onScenarioDiagnosticChange?.(null), [options.onScenarioDiagnosticChange])

  const close = () => {
    runtime.stop()
    setActivePreset(null)
    selfDirected.clear()
  }

  const branchActions = useMemo<SharedScenarioBranchAction[]>(() => {
    if (!runtime.scenario || !currentStageId) return []
    return (runtime.scenario.branches ?? [])
      .filter((branch) => branch.enabled !== false && branch.fromStageId === currentStageId && branchTriggers(branch).some((trigger) => trigger.type === 'manual'))
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .map((branch, index) => ({
        id: branch.id ?? `${currentStageId}:branch:${index}`,
        label: branch.label?.trim() || 'Choose path',
        targetLabel: runtime.scenario?.stages.find((stage) => stage.id === branch.toStageId)?.name,
        onSelect: async () => {
          if (runtime.standalone && branch.id) await runtime.standalone.choose(branch.id)
          else await runtime.goToStage(branch.toStageId, options.scenarioElapsedSeconds)
        },
      }))
  }, [runtime.scenario, runtime.standalone, currentStageId, options.scenarioElapsedSeconds])

  const previousStage = runtime.scenario && runtime.stageIndex > 0 ? runtime.scenario.stages[runtime.stageIndex - 1] : null
  const runtimePanel = activePreset && runtime.stage && runtime.status !== 'idle' ? <SharedScenarioRuntimePanel
    key={selfDirectedRun?.runId ?? runtime.standalone?.runId}
    standalone={runtime.standalone}
    assessmentRunId={selfDirectedRun?.runId}
    scenarioName={activePreset.name}
    stageName={runtime.stage.name}
    stageNumber={runtime.stageIndex + 1}
    stageCount={runtime.scenario?.stages.length ?? 0}
    notes={runtime.stage.notes}
    content={runtime.stage.content}
    selfDirected={Boolean(selfDirectedRun)}
    complete={runtime.standalone ? runtime.status === 'complete' : Boolean(selfDirectedRun) && finalStage}
    completionMessage="You have reached an endpoint in this scenario."
    manualAdvanceAvailable={(runtime.standalone ? !finalStage : !pathDriven && !finalStage) && runtime.stage.triggers.some((trigger) => trigger.type === 'manual')}
    onAdvance={async () => { await runtime.advance(options.scenarioElapsedSeconds) }}
    previousAvailable={Boolean(previousStage) && options.role === 'instructor'}
    onPrevious={previousStage ? async () => { await runtime.goToStage(previousStage.id, options.scenarioElapsedSeconds) } : undefined}
    branchActions={branchActions}
    onQuestionResult={(answered, correct) => setQuestionState({ answered, correct })
    }
    onMediaEvent={(event) => setMediaState((current) => event === 'ended' ? { ...current, ended: true } : { ...current, acknowledged: true })}
    onClose={close}
  /> : null

  return {
    activePreset,
    runtime,
    start,
    close,
    runtimeNode: runtime.error ? <div role="alert">{runtime.error}</div> : options.runtimeHost && runtimePanel ? createPortal(runtimePanel, options.runtimeHost) : runtimePanel,
    selfDirectedRun,
    selfDirectedError: selfDirected.error,
  }
}
