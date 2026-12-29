export type AlarmDisplayPriority = 'warning' | 'critical'

export interface AlarmDisplayEvaluation {
  key: string
  active: boolean
  priority?: AlarmDisplayPriority
  visible?: boolean
}

export interface AlarmDisplayLifecycleEntry {
  activeSince: number | null
  resolvedAt: number | null
}

/**
 * Select the single alarm shown in the shared alarm banner.
 *
 * Active critical > active warning > retained. Compare timestamps only
 * within a tier, so a recent recovery cannot mask a continuing alarm.
 */
export function selectDisplayedAlarmKey(
  evaluations: readonly AlarmDisplayEvaluation[],
  lifecycle: Readonly<Record<string, AlarmDisplayLifecycleEntry | undefined>>,
  visibleKeys: ReadonlySet<string>,
): string | null {
  const candidates = evaluations
    .map((evaluation, index) => {
      const entry = lifecycle[evaluation.key]
      return {
        evaluation,
        index,
        rank: !evaluation.active ? 0 : evaluation.priority === 'critical' ? 2 : 1,
        eventTime: (evaluation.active ? entry?.activeSince : entry?.resolvedAt) ?? Number.NEGATIVE_INFINITY,
      }
    })
    .filter(({ evaluation }) => evaluation.visible !== false && visibleKeys.has(evaluation.key))

  if (!candidates.length) return null

  let selected = candidates[0]
  for (const candidate of candidates.slice(1)) {
    if (candidate.rank < selected.rank) continue
    if (
      candidate.rank > selected.rank ||
      candidate.eventTime > selected.eventTime ||
      (candidate.eventTime === selected.eventTime && candidate.index > selected.index)
    ) {
      selected = candidate
    }
  }

  return selected.evaluation.key
}
