import type { ScenarioQuestionContent } from '../teaching/scenario/domain'

export type Assessment = ReadonlyMap<number, boolean>

// Count each answered MCQ once, even if a branch returns to the same stage.
// The shared runtime panel evaluates the answer and owns the question UI.
export function recordAnswer(score: Assessment, stage: number, question: ScenarioQuestionContent, correct: boolean): Assessment {
  if (!Number.isSafeInteger(stage) || stage < 1 || question.kind !== 'mcq' || !question.correctOptionId ||
      !question.options.some(option => option.id === question.correctOptionId) || score.has(stage)) return score
  return new Map(score).set(stage, correct)
}

export function scoreSummary(score: Assessment) {
  return { correct: Array.from(score.values()).filter(Boolean).length, answered: score.size }
}
