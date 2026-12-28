export type NibpInterval = 'off' | '2m' | '3m' | '5m'
export type NibpCommand = NibpInterval | 'stat'
export type NibpSample = { systolic: number; diastolic: number; mean: number }
export type NibpState = {
  revision: number
  generation: number
  cycle: number
  interval: NibpInterval
  requested?: boolean
  active?: { startedAt: number; peak: number }
  nextAt?: number
  reading?: NibpSample & { measuredAt: number; cycle: number; interval: NibpInterval }
  now: number
  cycleTime: number
  rate: number
}
export type LinkedNibp = {
  localMonitor?: Pick<import('./candidateMonitor').CandidateMonitor, 'cuffLimits'>
  instructor: boolean
  state?: NibpState & { receivedAt: number }
  send: (command: NibpCommand) => void
}

export function createNibpChannel(sample?: (index: number) => NibpSample | undefined) {
  let state: LinkedNibp['state']
  let pending: { revision: number; command: NibpCommand } | undefined
  let sent: typeof pending
  return {
    get state() { return state },
    get busy() { return Boolean(pending || state?.requested) },
    send(command: NibpCommand) {
      if (!state || pending?.command === command) return
      pending = { revision: state.revision, command }
    },
    request() {
      sent = pending
      if (sent) return sent
      const revision = state?.revision ?? 0
      if (sample && state?.requested) return { revision, sample: sample(state.cycle) }
      return { revision }
    },
    receive(reply?: NibpState) {
      if (!reply) return
      // A speed change updates the clock anchor, not the command revision.
      if (state?.revision !== reply.revision || state.rate !== reply.rate) {
        state = { ...reply, receivedAt: performance.now() }
      }
      if (sent === pending || pending?.revision !== reply.revision) pending = undefined
    },
  }
}
