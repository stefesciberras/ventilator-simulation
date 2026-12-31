import type { MonitorDisplayActionId } from '../core/monitorDisplayCapabilities'

type Changes = Partial<Record<MonitorDisplayActionId, boolean>>
type Target = { scope: string; generation: number; revision: number }
export type CandidateDisplay = Target & {
  commands: Partial<Record<MonitorDisplayActionId, { revision: number; enabled: boolean }>>
}
type Request = Target & { changes: Changes }

// Only the instructor sends commands. Coalesce presses between polls, but
// retry an in-flight batch unchanged if its acknowledgement was lost.
export function createCandidateDisplayChannel(instructor: boolean) {
  let confirmed: CandidateDisplay | undefined
  let pending: Request | undefined
  let queued: Changes = {}
  return {
    get current() { return confirmed },
    set(id: MonitorDisplayActionId, enabled: boolean) {
      if (instructor && confirmed) queued[id] = enabled
    },
    request() {
      if (!instructor) return undefined
      if (!pending && confirmed && Object.keys(queued).length) {
        const { scope, generation, revision } = confirmed
        pending = { scope, generation, revision: revision + 1, changes: queued }
        queued = {}
      }
      return pending ?? true
    },
    receive(next?: CandidateDisplay) {
      if (!next || next.scope !== confirmed?.scope || next.generation !== confirmed.generation) {
        pending = undefined
        queued = {}
      } else if (next.revision <= confirmed.revision) return
      if (pending && next && next.revision >= pending.revision) pending = undefined
      confirmed = next
    },
  }
}
