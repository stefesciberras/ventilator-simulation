// A transport boundary, not a simulator. No clinical command or UI is enabled.
type Role = 'instructor' | 'candidate'
type Scope = { session: string; epoch: number; generation: number; device: string }
type Probe = { id: string; kind: 'probe'; value: number; base: number }
export type Proposal = Probe & { actor: Role; device: string; epoch: number; generation: number }
export type Accepted = Proposal & { sequence: number; at: number }
type Receipt = { id?: string; sequence?: number; pending?: boolean; rejection?: string; error?: string }
type Decision = { id: string; accept: boolean; at: number }
export type ExchangeReply = {
  v: 1; scope: Scope; head: number; entries: Accepted[]; next?: Proposal
  reset?: string; rejected?: Receipt; submission?: Receipt; decision?: Receipt; error?: string
}
export type InterventionAdapter = {
  // Called only for a contiguous, accepted record, including the originator.
  apply: (entry: Accepted) => void
  onReset: (generation: number) => void
  onReceipt?: (result: Receipt) => void
}

export function createInterventionChannel(role: Role, adapter: InterventionAdapter) {
  let scope: Scope | undefined
  let applied = 0
  let ready = false
  let negotiate = true
  let next: Proposal | undefined
  let decision: Decision | undefined
  let reset: string | undefined
  const queue: Probe[] = []
  const outstanding = new Set<string>()
  const buffered = new Map<number, Accepted>()

  function clearPending(reason: string) {
    for (const id of outstanding) adapter.onReceipt?.({ id, error: reason })
    outstanding.clear()
    queue.length = 0
    decision = next = undefined
    reset = undefined
    buffered.clear()
  }

  function receive(reply: ExchangeReply | undefined) {
    if (!reply || reply.v !== 1 || !reply.scope) {
      // A settings-only peer must never silently accept an intervention.
      ready = false
      return
    }
    const incoming = reply.scope
    if (scope && (incoming.session !== scope.session || incoming.epoch < scope.epoch ||
        incoming.generation < scope.generation)) return
    if (reply.error) {
      ready = false
      clearPending(reply.error)
      negotiate = true
      // Re-negotiate; retain the local applied cursor until the new scope arrives.
      return
    }
    if (!Array.isArray(reply.entries) || !Number.isSafeInteger(reply.head)) return
    if (scope && (incoming.epoch !== scope.epoch || incoming.device !== scope.device ||
        incoming.generation !== scope.generation)) {
      clearPending('scope-changed')
      if (incoming.generation !== scope.generation) {
        applied = 0
        adapter.onReset(incoming.generation)
      }
    }
    negotiate = false
    scope = incoming
    if (reset && reply.reset === reset) reset = undefined
    if (reply.submission && queue.length) {
      const attempted = queue[0]
      const result = reply.submission
      if (result.id === attempted.id || result.error) {
        queue.shift()
        if (!result.pending) outstanding.delete(attempted.id)
        adapter.onReceipt?.({ ...result, id: attempted.id })
      }
    }
    if (reply.rejected?.id && outstanding.delete(reply.rejected.id)) adapter.onReceipt?.(reply.rejected)
    if (reply.decision && decision && (reply.decision.id === decision.id || reply.decision.error)) {
      adapter.onReceipt?.({ ...reply.decision, id: decision.id })
      decision = undefined
    }
    next = reply.next
    for (const entry of reply.entries) {
      if (entry.generation === scope.generation && entry.sequence > applied && entry.sequence <= reply.head &&
          !buffered.has(entry.sequence)) buffered.set(entry.sequence, entry)
    }
    while (buffered.has(applied + 1)) {
      const entry = buffered.get(applied + 1)!
      adapter.apply(entry)
      buffered.delete(++applied)
      if (outstanding.delete(entry.id)) adapter.onReceipt?.({ id: entry.id, sequence: entry.sequence })
    }
    ready = applied === reply.head
  }

  return {
    receive,
    request() {
      if (negotiate || !scope) return { v: 1, after: 0 }
      return { v: 1, scope, after: applied, submit: reset ? undefined : queue[0], decide: decision, reset,
        watch: reset ? undefined : outstanding.values().next().value }
    },
    suspend() { ready = false },
    close() { ready = false; clearPending('closed') },
    get ready() { return ready && !reset },
    get next() { return role === 'instructor' ? next : undefined },
    get applied() { return applied },
    submit(value: number, base: number) {
      if (!ready || reset || !Number.isInteger(value) || value < 0 || value > 255 ||
          !Number.isSafeInteger(base) || base < 0 || outstanding.size >= 32) return
      const id = crypto.randomUUID()
      outstanding.add(id)
      queue.push({ id, kind: 'probe', value, base })
      return id
    },
    decide(id: string, accept: boolean, at: number) {
      if (role !== 'instructor' || !ready || decision || reset || !next || next.id !== id ||
          !Number.isFinite(at) || at < 0) return false
      decision = { id, accept, at }
      return true
    },
    reset() {
      if (role !== 'instructor' || !ready || reset) return false
      reset = crypto.randomUUID()
      decision = undefined
      return true
    },
  }
}
