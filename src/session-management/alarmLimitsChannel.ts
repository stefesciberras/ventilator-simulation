import type { EdumonAlarmLimits } from '../edumon/alarmDefinitions'
import { edumonAlarmLimits } from '../edumon/alarmLimits.mjs'

export type AlarmLimitsReply = { revision: number; values: EdumonAlarmLimits; pending?: boolean }

export function createAlarmLimitsChannel(instructor: boolean, initial: EdumonAlarmLimits,
  apply: (values: EdumonAlarmLimits) => void) {
  let confirmed: AlarmLimitsReply | undefined
  let edit = instructor ? initial : undefined
  let sent: EdumonAlarmLimits | undefined
  let awaiting = false
  let pendingProposal: EdumonAlarmLimits | undefined
  return {
    change(values: EdumonAlarmLimits) {
      if (edumonAlarmLimits.valid(values)) edit = values
    },
    request() {
      const revision = confirmed?.revision ?? 0
      // Retry the same snapshot after a lost reply. Leave any later drag
      // queued until we know which pairs the room actually committed.
      if (!awaiting) {
        if (!instructor && pendingProposal && edit === pendingProposal) return { revision }
        sent = edit
      }
      awaiting = Boolean(sent)
      return { revision, values: sent }
    },
    receive(reply?: AlarmLimitsReply) {
      if (!reply) return
      if (!edumonAlarmLimits.valid(reply.values) || !Number.isSafeInteger(reply.revision) ||
          reply.revision < (confirmed?.revision ?? 1)) throw new Error('Invalid shared alarm limits')
      awaiting = false
      const previous = confirmed
      confirmed = reply
      const displayed = edit ?? previous?.values ?? initial
      const proposed = pendingProposal ?? sent
      pendingProposal = undefined
      if (edit && !previous && sent && edit !== sent) {
        // A drag during the first publish is newer than the initial snapshot.
        edit = edumonAlarmLimits.merge(sent, edit, reply.values)
      } else if (edit && previous) {
        if (!instructor && reply.pending && reply.revision === previous.revision) {
          pendingProposal = sent
          return
        }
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
      const next = edit ?? reply.values
      if (!previous || !edumonAlarmLimits.same(displayed, next)) apply(next)
    },
  }
}
