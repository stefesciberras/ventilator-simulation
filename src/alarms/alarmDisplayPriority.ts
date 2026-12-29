export type AlarmDisplayPriority = 'warning' | 'critical'

export interface AlarmDisplayEvaluation {
  key: string
  active: boolean
  priority?: AlarmDisplayPriority
  bannerPriority?: number
  visible?: boolean
}

export interface AlarmDisplayLifecycleEntry {
  activeSince: number | null
  resolvedAt: number | null
}

/**
 * Select the single alarm shown in the shared alarm banner.
 *
 * Active alarms outrank retained messages. Among active alarms compare
 * the configured priority, severity and activation time, in that order.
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
        // Unranked callers share the lowest active tier. Retained entries
        // use clearance time alone regardless of their former priority.
        rank: evaluation.active ? (evaluation.bannerPriority ?? 1) : 0,
        severity: evaluation.active && evaluation.priority === 'critical' ? 1 : 0,
        eventTime: (evaluation.active ? entry?.activeSince : entry?.resolvedAt) ?? Number.NEGATIVE_INFINITY,
      }
    })
    .filter(({ evaluation }) => evaluation.visible !== false && visibleKeys.has(evaluation.key))

  if (!candidates.length) return null

  let selected = candidates[0]
  for (const candidate of candidates.slice(1)) {
    const order = candidate.rank - selected.rank || candidate.severity - selected.severity
    if (order < 0) continue
    if (
      order > 0 ||
      candidate.eventTime > selected.eventTime ||
      (candidate.eventTime === selected.eventTime && candidate.index > selected.index)
    ) {
      selected = candidate
    }
  }

  return selected.evaluation.key
}
