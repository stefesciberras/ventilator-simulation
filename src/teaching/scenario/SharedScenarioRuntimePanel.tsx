import { useEffect, useRef, useState } from 'react'
import { recordAnswer, scoreSummary, type Assessment } from '../../session-management/assessment'
import { createPortal } from 'react-dom'
import { createCaseMediaSignedUrl, listCaseMediaByIds } from '../../caseMedia'
import { LOPPJUSIM_SESSION_ENDED_EVENT, LOPPJUSIM_SIMULATION_RESET_EVENT } from '../../core/platformEvents'
import { SharedDraggableModal } from '../SharedDraggableModal'
import { recordSessionLogEvent } from '../session/sessionLog'
import type { TeachingScenarioStageContent } from './runtimeCore'
import { getScenarioRuntimeIndicator, setScenarioRuntimeIndicator, useScenarioRuntimeTriggerInfo } from './runtimeUiState'
import { usePausedActions } from '../pausedActions'
import './SharedScenarioRuntimePanel.css'

export interface SharedScenarioBranchAction {
  id: string
  label: string
  targetLabel?: string
  onSelect: () => void | Promise<void>
}

interface SharedScenarioRuntimePanelProps {
  scenarioName: string
  stageName: string
  stageNumber: number
  stageCount: number
  instructions?: string
  /** Backwards-compatible alias for instructions. */
  notes?: string
  content?: TeachingScenarioStageContent
  manualAdvanceAvailable?: boolean
  onAdvance?: () => void | Promise<void>
  /** Retained for caller compatibility; previous-stage navigation is no longer shown. */
  previousAvailable?: boolean
  /** Retained for caller compatibility; previous-stage navigation is no longer shown. */
  onPrevious?: () => void | Promise<void>
  branchActions?: SharedScenarioBranchAction[]
  complete?: boolean
  completionTitle?: string
  completionMessage?: string
  selfDirected?: boolean
  assessmentRunId?: string
  simulationRole?: 'instructor' | 'candidate'
  overrideStages?: { id: string; name: string }[]
  onOverride?: (id: string) => Promise<boolean>
  onEnd?: () => void
  standalone?: {
    visit: number
    answerId?: string
    score?: { correct: number; answered: number }
    mediaAcknowledged: boolean
    answer: (optionId: string) => Promise<boolean>
    media: (event: 'ended' | 'acknowledged') => Promise<boolean>
  }
  onQuestionResult?: (answered: boolean, correct: boolean) => void
  onMediaEvent?: (event: 'ended' | 'acknowledged') => void
  onClose?: () => void
}

const TRIGGER_LONG_PRESS_MS = 800

function formatCountdown(seconds: number | undefined) {
  const safe = Math.max(0, Math.ceil(seconds ?? 0))
  const minutes = Math.floor(safe / 60)
  const remainder = safe % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`
}

function afterNextPaint(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()))
  })
}

function stageNameFromIndicator(): string | null {
  const label = getScenarioRuntimeIndicator()?.label
  if (!label) return null
  const separator = label.indexOf('·')
  return separator >= 0 ? label.slice(separator + 1).trim() || null : null
}

export function SharedScenarioRuntimePanel({
  simulationRole, overrideStages, onOverride, onEnd,
  scenarioName,
  stageName,
  stageNumber,
  stageCount,
  instructions,
  notes,
  content,
  manualAdvanceAvailable,
  onAdvance,
  branchActions = [],
  complete = false,
  completionTitle = 'Scenario complete',
  completionMessage = 'You have reached the end of this scenario.',
  selfDirected = false,
  assessmentRunId,
  standalone,
  onQuestionResult,
  onMediaEvent,
  onClose,
}: SharedScenarioRuntimePanelProps) {
  const [answerId, setAnswerId] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [assessment, setAssessment] = useState<Assessment>(() => new Map())
  const score = standalone?.score ?? scoreSummary(assessment)
  const [resolvedMediaUrl, setResolvedMediaUrl] = useState<string | null>(null)
  const [mediaAcknowledged, setMediaAcknowledged] = useState(false)
  const [questionHidden, setQuestionHidden] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [holdingTriggerId, setHoldingTriggerId] = useState<string | null>(null)
  const triggerHoldRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pause = usePausedActions()
  const triggerInfo = useScenarioRuntimeTriggerInfo()
  const stageRef = useRef({ stageNumber, visit: standalone?.visit, triggerInfo, onAdvance, branchActions })
  stageRef.current = { stageNumber, visit: standalone?.visit, triggerInfo, onAdvance, branchActions }

  const stageAction = (name: string, apply: (stage: typeof stageRef.current) => void | Promise<void>) => {
    pause.run(name, () => {
      const current = stageRef.current
      if (current.stageNumber === stageNumber && current.visit === standalone?.visit) return apply(current)
    })
  }

  const cancelTriggerHold = () => {
    if (triggerHoldRef.current) clearTimeout(triggerHoldRef.current)
    triggerHoldRef.current = null
    setHoldingTriggerId(null)
  }

  const beginTriggerHold = (triggerId: string, onForce: (() => void | Promise<void>) | undefined) => {
    cancelTriggerHold()
    if (!onForce) return
    setHoldingTriggerId(triggerId)
    triggerHoldRef.current = setTimeout(() => {
      triggerHoldRef.current = null
      setHoldingTriggerId(null)
      stageAction('Scenario trigger', current => current.triggerInfo.find(t => t.id === triggerId)?.onForce?.())
    }, TRIGGER_LONG_PRESS_MS)
  }

  useEffect(() => {
    setAnswerId(standalone?.answerId ?? null)
    setSubmitted(Boolean(standalone?.answerId))
    setMediaAcknowledged(standalone?.mediaAcknowledged ?? false)
    setHidden(false)
    cancelTriggerHold()
    onQuestionResult?.(false, false)
  }, [stageNumber, standalone?.visit, standalone?.answerId, standalone?.mediaAcknowledged])

  useEffect(() => {
    setQuestionHidden(false)
  }, [stageNumber, standalone?.visit, assessmentRunId])

  useEffect(() => () => {
    if (triggerHoldRef.current) clearTimeout(triggerHoldRef.current)
  }, [])

  useEffect(() => {
    if (selfDirected || !onClose) return
    const stopForEndedSession = () => onClose()
    const stopForSimulationReset = () => onClose()
    window.addEventListener(LOPPJUSIM_SESSION_ENDED_EVENT, stopForEndedSession)
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, stopForSimulationReset)
    return () => {
      window.removeEventListener(LOPPJUSIM_SESSION_ENDED_EVENT, stopForEndedSession)
      window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, stopForSimulationReset)
    }
  }, [selfDirected, onClose])

  const question = content?.kind === 'question' ? content.question : null
  const media = content?.kind === 'media' ? content.media : null
  const instructionText = instructions ?? notes
  const sessionRole = typeof document === 'undefined' ? 'standalone' : document.documentElement.dataset.loppjusimSessionRole
  const manualControlsAllowed = simulationRole ? simulationRole === 'instructor' : selfDirected || sessionRole !== 'candidate'
  const manualAvailable = manualControlsAllowed && !complete && (Boolean(manualAdvanceAvailable) || branchActions.length > 0)
  const manualStatus = !manualAvailable
    ? 'Not available'
    : branchActions.length > 1
      ? 'Available → choose a path below'
      : branchActions.length === 1
        ? `Available → ${branchActions[0].targetLabel ?? branchActions[0].label}`
        : stageNumber < stageCount
          ? `Available → Stage ${stageNumber + 1}`
          : 'Available → Scenario complete'

  useEffect(() => {
    if (selfDirected) return
    setScenarioRuntimeIndicator({
      label: `${stageNumber}/${stageCount} · ${stageName}`,
      manualAvailable,
      open: () => setHidden(false),
    })
    return () => setScenarioRuntimeIndicator(null)
  }, [selfDirected, stageNumber, stageCount, stageName, manualAvailable])

  useEffect(() => {
    setResolvedMediaUrl(null)
    if (!media) return
    if (/^(https?:|data:|blob:)/i.test(media.storagePath)) {
      setResolvedMediaUrl(media.storagePath)
      return
    }
    if (!media.mediaId) return
    let cancelled = false
    void listCaseMediaByIds([media.mediaId])
      .then((rows) => rows[0] ? createCaseMediaSignedUrl(rows[0].storage_path, 3600) : null)
      .then((url) => { if (!cancelled) setResolvedMediaUrl(url) })
      .catch(() => undefined)
    return () => { cancelled = true }
  }, [media?.mediaId, media?.storagePath])

  const submit = () => {
    if (pause.blocked || !question || !answerId || submitted) return
    stageAction('Submit answer', submitAnswer)
  }

  const submitAnswer = () => {
    if (!question || !answerId || submitted) return
    if (standalone) {
      if (simulationRole !== 'instructor') void standalone.answer(answerId)
      return
    }
    const correct = question.kind === 'poll' || question.correctOptionId == null || question.correctOptionId === answerId
    if (assessmentRunId) setAssessment(previous => recordAnswer(previous, stageNumber, question, correct))
    setSubmitted(true)
    onQuestionResult?.(true, correct)
  }

  const runManualTransition = async (action: () => void | Promise<void>, knownTargetLabel?: string) => {
    const fromStageName = stageName
    const fromStageNumber = stageNumber
    await action()
    if (standalone) return
    if (!knownTargetLabel) await afterNextPaint()
    const toStageName = knownTargetLabel
      ?? stageNameFromIndicator()
      ?? (fromStageNumber < stageCount ? `Stage ${fromStageNumber + 1}` : 'Scenario complete')

    await recordSessionLogEvent({
      category: 'scenario',
      eventType: 'scenario.manual_trigger',
      label: `Manual trigger: ${fromStageName} → ${toStageName}`,
      details: {
        scenarioName,
        fromStageName,
        fromStageNumber,
        toStageName,
      },
    })
  }

  const runSingleManualAction = (current: typeof stageRef.current) => {
    const { branchActions, onAdvance } = current
    if (!manualAvailable) return
    if (branchActions.length === 1) {
      const branch = branchActions[0]
      return runManualTransition(branch.onSelect, branch.targetLabel)
      return
    }
    if (branchActions.length === 0 && manualAdvanceAvailable && onAdvance) return runManualTransition(onAdvance)
  }

  const safeStageCount = Math.max(1, stageCount)
  const progress = Math.max(0, Math.min(100, (stageNumber / safeStageCount) * 100))

  const activeQuestion = !complete || assessmentRunId || standalone ? question : null
  const answered = submitted || Boolean(standalone?.answerId)
  const questionModal = !pause.blocked && activeQuestion && !answered && !questionHidden && simulationRole !== 'instructor' &&
    <SharedDraggableModal ariaLabel="Scenario question" className="shared-scenario-question-modal"
      eyebrow={stageName} title={activeQuestion.title || 'Scenario question'}
      onClose={() => setQuestionHidden(true)} closeLabel="Hide question">
      <div className="shared-scenario-runtime-question">
        <p>{activeQuestion.body}</p>
        <div>{activeQuestion.options.map(option => <label key={option.id}>
          <input type="radio" name={`scenario-runtime-question-${stageNumber}`} checked={answerId === option.id}
            onChange={() => setAnswerId(option.id)} />
          <span>{option.text}</span>
        </label>)}</div>
        <button type="button" disabled={!answerId} onClick={submit}>Submit answer</button>
      </div>
    </SharedDraggableModal>
  const questionPortal = questionModal && typeof document !== 'undefined' ? createPortal(questionModal, document.body) : questionModal

  // The candidate receives the question, never the instructor's stage controls.
  if (simulationRole === 'candidate') return questionPortal

  const panelBody = <>
    <div className="shared-scenario-runtime-progress" aria-label={`Scenario progress: stage ${stageNumber} of ${stageCount}`}><i style={{ width: `${progress}%` }} /></div>
    {simulationRole === 'instructor' && <div>
      {!complete && <label>Override stage <select value={overrideStages?.[stageNumber - 1]?.id}
        onChange={event => {
          const id = event.target.value
          stageAction('Stage override', async () => { await onOverride?.(id) })
        }}>
        {overrideStages?.map(stage => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
      </select></label>}
      <button type="button" onClick={onEnd}>End scenario</button>
    </div>}
    {instructionText && <p className="shared-scenario-runtime-instructions">{instructionText}</p>}
    {media && <div className="shared-scenario-runtime-media">
      <strong>{media.title || 'Scenario media'}</strong>
      {resolvedMediaUrl ? (media.mediaKind === 'video' ? <video controls playsInline src={resolvedMediaUrl} onEnded={() => standalone ? void standalone.media('ended') : onMediaEvent?.('ended')} /> : <img src={resolvedMediaUrl} alt={media.title || 'Scenario media'} />) : <small>{media.mediaId ? 'Loading scenario media…' : `Teaching media reference: ${media.storagePath || 'not selected'}`}</small>}
      {!mediaAcknowledged && <button type="button" className="scenario-builder-primary" onClick={() => stageAction('Acknowledge media', async () => {
        if (standalone) await standalone.media('acknowledged')
        else { setMediaAcknowledged(true); onMediaEvent?.('acknowledged') }
      })}>Acknowledge media</button>}
      {mediaAcknowledged && <small>Media acknowledged.</small>}
    </div>}
    {(standalone || assessmentRunId) && score.answered > 0 && <output className="scenario-mcq-score">
      MCQ score · {score.correct} correct of {score.answered} answered
    </output>}
    {activeQuestion && (answered ? <div className="shared-scenario-runtime-answer">
      Answer submitted: {activeQuestion.options.find(option => option.id === (standalone?.answerId ?? answerId))?.text}
      {activeQuestion.explanation && <p>{activeQuestion.explanation}</p>}
    </div> : simulationRole === 'instructor' ? <span>Awaiting candidate answer</span>
      : questionHidden && <button type="button" onClick={() => setQuestionHidden(false)}>Reopen question</button>)}
    {complete ? <div className="shared-scenario-runtime-complete"><strong>{completionTitle}</strong><span>{completionMessage}</span></div> : manualControlsAllowed && <div className="shared-scenario-runtime-triggers">
      <strong>Triggers</strong>
      <button
        type="button"
        className="shared-scenario-trigger-row manual"
        disabled={!manualAvailable}
        onClick={branchActions.length <= 1 ? () => stageAction('Advance scenario', current => runSingleManualAction(current)) : undefined}
      >
        <span>Manual</span>
        <em>{manualStatus}</em>
      </button>
      {branchActions.length > 1 && <div className="shared-scenario-manual-paths">
        {branchActions.map((branch) => <button type="button" key={branch.id} onClick={() => stageAction(branch.label, current => {
          const selected = current.branchActions.find(item => item.id === branch.id)
          if (selected) return runManualTransition(selected.onSelect, selected.targetLabel)
        })}>
          <span>{branch.label}</span>{branch.targetLabel && <em>→ {branch.targetLabel}</em>}
        </button>)}
      </div>}
      {triggerInfo.map((trigger) => trigger.kind === 'time' ? <div className={`shared-scenario-trigger-row informational time ${trigger.paused ? 'paused' : ''}`} key={trigger.id}>
        <span>{trigger.label}</span>
        <div className="shared-scenario-time-trigger-controls">
          <time aria-label={`${formatCountdown(trigger.remainingSeconds)} remaining`}>{formatCountdown(trigger.remainingSeconds)}</time>
          {trigger.detail && <em>{trigger.detail}</em>}
          {trigger.onTogglePause && <button type="button" onClick={trigger.onTogglePause}>{trigger.paused ? 'Continue' : 'Pause'}</button>}
        </div>
      </div> : <button
        type="button"
        data-no-drag="true"
        className={`shared-scenario-trigger-row informational forceable ${holdingTriggerId === trigger.id ? 'holding' : ''}`}
        key={trigger.id}
        aria-label={`${trigger.label}. ${trigger.detail}. Press and hold to trigger.`}
        title="Press and hold to trigger this transition"
        onPointerDown={(event) => {
          event.stopPropagation()
          event.currentTarget.setPointerCapture?.(event.pointerId)
          beginTriggerHold(trigger.id, trigger.onForce)
        }}
        onPointerUp={(event) => {
          event.stopPropagation()
          cancelTriggerHold()
          if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture?.(event.pointerId)
        }}
        onPointerCancel={(event) => {
          event.stopPropagation()
          cancelTriggerHold()
        }}
        onKeyDown={(event) => {
          if ((event.key === 'Enter' || event.key === ' ') && !event.repeat) beginTriggerHold(trigger.id, trigger.onForce)
        }}
        onKeyUp={(event) => {
          if (event.key === 'Enter' || event.key === ' ') cancelTriggerHold()
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <span>{trigger.label}</span>
        <em>{trigger.detail}</em>
      </button>)}
    </div>}
  </>

  if (!selfDirected) {
    if (hidden) return questionPortal
    const modal = <SharedDraggableModal ariaLabel="Active scenario stage" eyebrow={scenarioName} title={`${stageNumber}/${stageCount} · ${stageName}`} onClose={() => setHidden(true)} closeLabel="Hide stage controls" className={`shared-scenario-runtime-modal ${complete ? 'complete' : ''}`}>
      <div className={`shared-scenario-runtime-panel modal-runtime ${complete ? 'complete' : ''}`}>{panelBody}</div>
    </SharedDraggableModal>
    return <>{typeof document !== 'undefined' ? createPortal(modal, document.body) : modal}{questionPortal}</>
  }

  return <>{questionPortal}<aside className={`shared-scenario-runtime-panel self-directed ${complete ? 'complete' : ''}`} aria-label="Active scenario stage">
    <header>
      <div><span>{scenarioName}</span><strong>{stageNumber}/{stageCount} · {stageName}</strong></div>
      {onClose && <button type="button" onClick={onClose} aria-label="Exit scenario">×</button>}
    </header>
    {panelBody}
  </aside></>
}
