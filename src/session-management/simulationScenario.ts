import type { CandidateDisplay } from './candidateDisplay'
import type { ScenarioQuestionOption } from '../teaching/scenario/domain'

type Cursor = Pick<CandidateDisplay, 'scope' | 'generation'> & { runId: string; visit: number }
export type ScenarioView = {
  name: string; stage: string; number: number; total: number; complete: boolean
  question?: { title: string; body: string; options: ScenarioQuestionOption[] }
  answered?: string; mediaAcknowledged: boolean
}
export type ScenarioFrame = Cursor & {
  revision: number; view: ScenarioView | null
  monitoring?: Partial<Record<keyof CandidateDisplay['commands'], boolean>>
}
export type ScenarioState = Omit<ScenarioFrame, 'monitoring'> & {
  answer?: string
  actions?: { actor: 'instructor' | 'candidate'; action: string; sequence: number }[]
  settings?: { actor: 'instructor' | 'candidate'; path: string }[]
}
type Response = Cursor & { optionId: string }

// A retry carries the same visit and revision, never a new clinical command.
export function simulationScenario(instructor: boolean) {
  let state: ScenarioState | undefined
  let pending: ScenarioFrame | Response | undefined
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
    request() { return pending },
    receive(next: ScenarioState | undefined, display?: CandidateDisplay, paused = false) {
      if (paused && !instructor) pending = undefined
      if (pending && (pending.scope !== display?.scope || pending.generation !== display.generation ||
          ('revision' in pending ? (next?.revision ?? 0) >= pending.revision :
            !next || pending.runId !== next.runId || pending.visit !== next.visit || next.answer || next.view?.answered))) pending = undefined
      if (JSON.stringify(state) !== JSON.stringify(next)) state = next
    },
  }
}
