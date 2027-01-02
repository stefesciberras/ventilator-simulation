import type { CandidateDisplay } from './candidateDisplay'
import type { ScenarioQuestionOption } from '../teaching/scenario/domain'

export type Cursor = Pick<CandidateDisplay, 'scope' | 'generation'> & { runId: string; visit: number }
export type ScenarioView = {
  name: string; stage: string; number: number; total: number; complete: boolean
  question?: { title: string; body: string; options: ScenarioQuestionOption[] }
  answered?: string; mediaAcknowledged: boolean
  media?: { title: string; kind: 'image' | 'video' }
  mediaEnded?: boolean
}
export type ScenarioFrame = Cursor & {
  revision: number; view: ScenarioView | null
  monitoring?: Partial<Record<keyof CandidateDisplay['commands'], boolean>>
}
export type ScenarioState = Omit<ScenarioFrame, 'monitoring'> & {
  answer?: string
  mediaAvailable?: boolean
  mediaResponse?: 'acknowledged' | 'ended'
  actions?: { actor: 'instructor' | 'candidate'; action: string; sequence: number }[]
  settings?: { actor: 'instructor' | 'candidate'; path: string }[]
}
type Response = Cursor & ({ optionId: string } | { media: 'acknowledged' | 'ended' | 'retry' })
type Grant = Cursor & { revision: number; mediaUrl: string | null }

export function cursor({ scope, generation, runId, visit }: Cursor): Cursor {
  return { scope, generation, runId, visit }
}

// A retry carries the same visit and revision, never a new clinical command.
export function simulationScenario(instructor: boolean) {
  let state: ScenarioState | undefined
  let pending: ScenarioFrame | Response | Grant | undefined
  function confirmed(input: NonNullable<typeof pending>, next?: ScenarioState) {
    if ('mediaUrl' in input) return !next || next.revision !== input.revision || next.mediaAvailable !== undefined
    if ('revision' in input) return (next?.revision ?? 0) >= input.revision
    if (!next?.view || next.view.complete || next.runId !== input.runId || next.visit !== input.visit) return true
    if ('optionId' in input) return Boolean(next.answer || next.view.answered)
    if (input.media === 'retry') return next.mediaAvailable !== false
    return next.mediaAvailable === false || Boolean(next.mediaResponse ||
      (input.media === 'ended' ? next.view.mediaEnded : next.view.mediaAcknowledged))
  }
  return {
    get state() { return state },
    get busy() { return Boolean(pending) },
    publish(frame: ScenarioFrame) {
      if (!instructor || pending || frame.revision !== (state?.revision ?? 0) + 1) return false
      pending = frame
      return true
    },
    answer(optionId: string) {
      if (instructor || pending || !state?.view?.question?.options.some(o => o.id === optionId) ||
          state.answer || state.view.answered || state.view.complete) return false
      const { scope, generation, runId, visit } = state
      pending = { scope, generation, runId, visit, optionId }
      return true
    },
    grant(current: ScenarioState, mediaUrl: string | null) {
      if (!instructor || pending || !state?.view?.media || state.view.complete ||
          state.revision !== current.revision || state.runId !== current.runId ||
          state.scope !== current.scope || state.generation !== current.generation || state.visit !== current.visit) return false
      pending = { ...cursor(state), revision: state.revision, mediaUrl }
      return true
    },
    media(media: 'acknowledged' | 'ended' | 'retry') {
      if (instructor || pending || !state?.view?.media || state.view.complete || state.mediaResponse ||
          (media === 'retry' ? state.mediaAvailable !== false : !state.mediaAvailable) ||
          (media === 'ended' && (state.view.media.kind !== 'video' || state.view.mediaEnded)) ||
          (media === 'acknowledged' && state.view.mediaAcknowledged)) return false
      pending = { ...cursor(state), media }
      return true
    },
    request() { return pending },
    receive(next: ScenarioState | undefined, display?: CandidateDisplay, paused = false) {
      if (paused && !instructor) pending = undefined
      if (pending && (pending.scope !== display?.scope || pending.generation !== display.generation ||
          confirmed(pending, next))) pending = undefined
      if (JSON.stringify(state) !== JSON.stringify(next)) state = next
    },
  }
}
