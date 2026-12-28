import type { EdumonAlarmLimits } from '../edumon/alarmDefinitions'
import { edumonAlarmLimits, matchingAdjustments } from '../edumon/alarmLimits.mjs'
import type { AcceptedLimit, CompletedLimit, LimitAdjustment, simulationAlarmLog } from '../edumon/alarmLimitLog'

export type AlarmLimitsReply = { revision: number; values: EdumonAlarmLimits; pending?: boolean; logId?: string; events?: AcceptedLimit[] }

export function createAlarmLimitsChannel(instructor: boolean, initial: EdumonAlarmLimits,
  apply: (values: EdumonAlarmLimits) => void, log?: ReturnType<typeof simulationAlarmLog>) {
  let confirmed: AlarmLimitsReply | undefined
  let edit = instructor ? initial : undefined
  let sent: EdumonAlarmLimits | undefined
  let awaiting = false
  let pendingProposal: EdumonAlarmLimits | undefined
  let completed: CompletedLimit[] = []
  let sentCompleted: CompletedLimit[] = []
  let pendingCompleted: CompletedLimit[] = []
  return {
    complete(adjustment: LimitAdjustment) {
      if (log && adjustment.from !== adjustment.to)
        completed.push({ ...adjustment, id: crypto.randomUUID() })
    },
    change(values: EdumonAlarmLimits) {
      if (edumonAlarmLimits.valid(values)) edit = values
    },
    request() {
      const revision = confirmed?.revision ?? 0
      // Retry the same snapshot after a lost reply. Leave any later drag
      // queued until we know which pairs the room actually committed.
      const cursor = log?.cursor() ?? {}
      if (!awaiting) {
        if (!instructor && pendingProposal && edit === pendingProposal && !completed.length)
          return { revision, ...cursor }
        sent = edit
        sentCompleted = [...pendingCompleted, ...completed.splice(0, 64 - pendingCompleted.length)]
      }
      awaiting = Boolean(sent || sentCompleted.length)
      return { revision, values: sent, ...cursor, ...(sentCompleted.length ? { completed: sentCompleted } : {}) }
    },
    receive(reply?: AlarmLimitsReply) {
      if (!reply) return
      if (!edumonAlarmLimits.valid(reply.values) || !Number.isSafeInteger(reply.revision) ||
          reply.revision < (confirmed?.revision ?? 1)) throw new Error('Invalid shared alarm limits')
      if (reply.events || reply.logId) log?.accept(reply.events ?? [], reply.logId)
      awaiting = false
      const previous = confirmed
      confirmed = reply
      const displayed = edit ?? previous?.values ?? initial
      const proposed = pendingProposal ?? sent
      const batch = sentCompleted.length ? sentCompleted : pendingCompleted
      sentCompleted = []
      pendingCompleted = []
      pendingProposal = undefined
      if (!instructor && previous && reply.pending && reply.revision === previous.revision) {
        pendingProposal = sent
        pendingCompleted = batch
        return
      }
      if (edit && !previous && sent && edit !== sent) {
        // A drag during the first publish is newer than the initial snapshot.
        edit = edumonAlarmLimits.merge(sent, edit, reply.values)
      } else if (edit && previous) {
        if (!instructor && reply.revision > previous.revision) {
          // A publish may have arrived before our proposal. Retry only pairs
          // untouched since our base revision; a conflict rejects the whole pair.
          // If the previous proposal was accepted, an in-flight drag on that
          // pair is newer. A different authoritative value still wins.
          edit = edumonAlarmLimits.merge(previous.values, reply.values, edit, proposed)
        } else if (!instructor && previous.pending && edit === sent) {
          // A controller reattachment can clear an uncommitted proposal.
          sent = undefined
        } else if (edit !== sent) {
          // A newer drag during the poll must not replay an old full snapshot.
          edit = edumonAlarmLimits.merge(sent ?? previous.values, edit, reply.values)
        } else {
          edit = undefined
        }
      } else {
        // On attachment the room wins over saved preferences.
        edit = undefined
      }
      if (edit && edumonAlarmLimits.same(edit, reply.values)) edit = undefined
      // Only rebase uncommitted adjustments whose pair survived the same
      // merge as the live limits. The room, not value equality, decides credit.
      if (edit) {
        const retry = matchingAdjustments(batch, edit).filter(item => edit?.[item.key] !== reply.values[item.key])
        completed.unshift(...retry)
      }
      const next = edit ?? reply.values
      completed = matchingAdjustments(completed, next)
      if (!previous || !edumonAlarmLimits.same(displayed, next)) apply(next)
    },
  }
}
