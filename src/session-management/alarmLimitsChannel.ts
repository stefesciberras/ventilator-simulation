import type { EdumonAlarmLimits } from '../edumon/alarmDefinitions'
import { edumonAlarmLimits } from '../edumon/alarmLimits.mjs'

export type AlarmLimitsReply = { revision: number; values: EdumonAlarmLimits; pending?: boolean }

export function createAlarmLimitsChannel(instructor: boolean, initial: EdumonAlarmLimits,
  apply: (values: EdumonAlarmLimits) => void) {
  let confirmed: AlarmLimitsReply | undefined
  let edit = instructor ? initial : undefined
  let sent: EdumonAlarmLimits | undefined
  return {
    change(values: EdumonAlarmLimits) {
      if (edumonAlarmLimits.valid(values)) edit = values
    },
    request() {
      sent = edit
      return { revision: confirmed?.revision ?? 0, values: sent }
    },
    receive(reply?: AlarmLimitsReply) {
      if (!reply) return
      if (!edumonAlarmLimits.valid(reply.values) || !Number.isSafeInteger(reply.revision) ||
          reply.revision < (confirmed?.revision ?? 1)) throw new Error('Invalid shared alarm limits')
      const previous = confirmed
      confirmed = reply
      if (edit && edit !== sent && previous) {
        // Preserve a newer drag while adopting unrelated changes from the room.
        edit = edumonAlarmLimits.merge(sent ?? previous.values, edit, reply.values)
        apply(edit)
        return
      }
      if (!instructor && reply.pending && edit) return
      const displayed = edit ?? previous?.values ?? initial
      edit = undefined
      if (!previous || !edumonAlarmLimits.same(displayed, reply.values)) apply(reply.values)
    },
  }
}
