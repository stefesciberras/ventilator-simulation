import type { EdumonAlarmLimits } from '../edumon/alarmDefinitions'
import { mergeAlarmLimits, sameAlarmLimits, validAlarmLimits } from './alarmLimits.mjs'

export type AlarmLimitsReply = { revision: number; values: EdumonAlarmLimits; pending?: boolean }

export function createAlarmLimitsChannel(instructor: boolean, initial: EdumonAlarmLimits,
  apply: (values: EdumonAlarmLimits) => void) {
  let confirmed: AlarmLimitsReply | undefined
  let edit = instructor ? initial : undefined
  let sent: EdumonAlarmLimits | undefined
  return {
    change(values: EdumonAlarmLimits) {
      if (validAlarmLimits(values)) edit = values
    },
    request() {
      sent = edit
      return { revision: confirmed?.revision ?? 0, values: sent }
    },
    receive(reply?: AlarmLimitsReply) {
      if (!reply) return
      if (!validAlarmLimits(reply.values) || !Number.isSafeInteger(reply.revision) ||
          reply.revision < (confirmed?.revision ?? 1)) throw new Error('Invalid shared alarm limits')
      const previous = confirmed
      confirmed = reply
      if (edit && edit !== sent && previous) {
        // Preserve a newer drag while adopting unrelated changes from the room.
        edit = mergeAlarmLimits(sent ?? previous.values, edit, reply.values)
        apply(edit)
        return
      }
      if (!instructor && reply.pending && edit) return
      const displayed = edit ?? previous?.values ?? initial
      edit = undefined
      if (!previous || !sameAlarmLimits(displayed, reply.values)) apply(reply.values)
    },
  }
}
