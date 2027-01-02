import { withSessionLogActor } from '../teaching/session/sessionLog'
import type { ClinicalAdapter, ClinicalCommand, ClinicalCheckpoint } from './clinicalTypes'

// Keep one submission queue and one applied cursor for either negotiated protocol.
type Role = 'instructor' | 'candidate'
type Scope = { session: string; epoch: number; generation: number; device: string }
type Probe = { id: string; kind: 'probe'; value: number; base: number }
type Clinical = ClinicalCommand & { id: string; kind: 'clinical'; base: number }
type Submission = Probe | Clinical
export type Proposal = Submission & { actor: Role; device: string; epoch: number; generation: number }
export type Accepted = Proposal & { sequence: number; at: number }
type Receipt = { id?: string; sequence?: number; pending?: boolean; rejection?: string; error?: string }
type Decision = { id: string; accept: boolean; at: number }
export type ExchangeReply = {
  v: 1 | 2; catalogue?: string; checkpoint?: ClinicalCheckpoint; scope: Scope; head: number; entries: Accepted[]; next?: Proposal
  reset?: string; rejected?: Receipt; submission?: Receipt; decision?: Receipt; error?: string
}
export type InterventionAdapter = {
  clinical?: ClinicalAdapter
  // Called only for a contiguous, accepted record, including the originator.
  apply: (entry: Accepted) => void
  onReset: (generation: number) => void
  onReceipt?: (result: Receipt) => void
}

export function createInterventionChannel(role: Role, adapter: InterventionAdapter) {
  let scope: Scope | undefined
  let applied = 0
  let ready = false
  let generation: number | undefined
  let negotiate = true
  let next: Proposal | undefined
  let decision: Decision | undefined
  let reset: string | undefined
  const clinical = adapter.clinical
  const queue: Submission[] = []
  let frozenCheckpoint: ClinicalCheckpoint | undefined
  let resetResult: ((ok: boolean) => void) | undefined
  let recovering = false
  let lastCheckpoint = ''
  let lastAt = 0
  let protocolIssue = ''
  const outstanding = new Set<string>()
  const buffered = new Map<number, Accepted>()

  function clearPending(reason: string) {
    for (const id of outstanding) adapter.onReceipt?.({ id, error: reason })
    outstanding.clear()
    queue.length = 0
    decision = next = undefined
    reset = undefined
    frozenCheckpoint = undefined
    resetResult?.(false)
    resetResult = undefined
    buffered.clear()
  }

  function issue(message: string) {
    protocolIssue = message
    ready = false
    clinical?.report(message)
  }

  function receive(reply: ExchangeReply | undefined) {
    if (!reply || reply.v !== (clinical ? 2 : 1) || !reply.scope) {
      // A settings-only peer must never silently accept an intervention.
      issue('Action protocol unavailable')
      return
    }
    const incoming = reply.scope
    if (scope && (incoming.session !== scope.session || incoming.epoch < scope.epoch ||
        incoming.generation < scope.generation)) return
    if (reply.error) {
      ready = false
      clearPending(reply.error)
      issue(reply.error === 'catalogue-mismatch' ? 'Action library differs · Reopen both monitors'
        : reply.error === 'waiting-for-catalogue' ? 'Waiting for instructor action library' : 'Actions: ' + reply.error)
      negotiate = true
      // Re-negotiate; retain the local applied cursor until the new scope arrives.
      return
    }
    if (clinical && reply.catalogue !== clinical.catalogue) {
      issue('Action library differs')
      return
    }
    if (!Array.isArray(reply.entries) || !Number.isSafeInteger(reply.head)) return
    if (clinical && !negotiate && incoming.generation === scope?.generation && reply.head < applied) return
    if (scope && (incoming.epoch !== scope.epoch || incoming.device !== scope.device ||
        incoming.generation !== scope.generation)) {
      const resetConfirmed = reset && reply.reset === reset ? resetResult : undefined
      if (resetConfirmed) resetResult = undefined
      clearPending('scope-changed')
      if (incoming.generation !== scope.generation) {
        applied = 0
        adapter.onReset(incoming.generation)
        lastCheckpoint = ''
        lastAt = 0
      }
      resetConfirmed?.(true)
    }
    if (clinical && negotiate) {
      // Only a fresh negotiation may install a checkpoint. Do not rewind a
      // live cursor or re-fire historical triggers on a replacement monitor.
      if (reply.checkpoint && reply.checkpoint.position >= applied && reply.checkpoint.position <= reply.head) {
        try {
          clinical.restore(reply.checkpoint)
        } catch {
          issue('Incompatible action checkpoint · Reopen monitor')
          return
        }
        applied = reply.checkpoint.position
        lastAt = reply.checkpoint.at
      } else if (reply.head > applied) {
        issue('Missing action checkpoint')
        return
      }
      recovering = true
    }
    negotiate = false
    scope = incoming
    if (reset && reply.reset === reset) reset = undefined
    if (clinical && reset) return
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
      frozenCheckpoint = undefined
    }
    next = reply.next
    for (const entry of reply.entries) {
      if (entry.generation === scope.generation && entry.sequence > applied && entry.sequence <= reply.head &&
          !buffered.has(entry.sequence)) buffered.set(entry.sequence, entry)
    }
    while (buffered.has(applied + 1)) {
      const entry = buffered.get(applied + 1)!
      if (clinical) {
        try {
          if (entry.kind !== 'clinical' || entry.at < lastAt) throw new Error('Invalid clinical sequence')
          withSessionLogActor(entry.actor, () => clinical.apply(entry, entry.id, entry.at, recovering))
          lastAt = entry.at
        } catch {
          clearPending('invalid-state')
          issue('Action recovery required · Reopen monitor')
          return
        }
      } else adapter.apply(entry)
      buffered.delete(++applied)
      if (outstanding.delete(entry.id)) adapter.onReceipt?.({ id: entry.id, sequence: entry.sequence })
    }
    ready = applied === reply.head
    if (ready) {
      generation = incoming.generation
      recovering = false
      if (protocolIssue) {
        protocolIssue = ''
        clinical?.report('')
      }
    }
  }

  return {
    receive,
    request() {
      if (clinical) {
        const hello = { v: 2, catalogue: clinical.catalogue }
        if (negotiate || !scope) return { ...hello, after: 0 }
        if (reset) return { ...hello, scope, after: applied, reset }
        let checkpoint: ClinicalCheckpoint | undefined
        if (role === 'instructor' && ready) {
          if (!decision && next?.kind === 'clinical') {
            const accept = clinical.approve(next, next.actor)
            if (accept) frozenCheckpoint = clinical.checkpoint(applied)
            decision = { id: next.id, accept, at: frozenCheckpoint?.at ?? clinical.clock() }
          }
          if (frozenCheckpoint) checkpoint = frozenCheckpoint
          else {
            const state = clinical.checkpoint(applied)
            // A changing measurement must not trigger extra checkpoint writes.
            const key = JSON.stringify({ ...state, bisIndex: undefined, bisSample: undefined, at: Math.floor(state.at) })
            if (key !== lastCheckpoint) {
              checkpoint = state
              lastCheckpoint = key
            }
          }
        }
        return { ...hello, scope, after: applied, checkpoint, decide: decision, submit: queue[0],
          watch: outstanding.values().next().value }
      }
      if (negotiate || !scope) return { v: 1, after: 0 }
      return { v: 1, scope, after: applied, submit: reset ? undefined : queue[0], decide: decision, reset,
        watch: reset ? undefined : outstanding.values().next().value }
    },
    suspend() { ready = false; lastCheckpoint = '' },
    close() { ready = false; clearPending('closed') },
    get ready() { return ready && !reset },
    get session() { return scope?.session },
    get generation() { return generation },
    get busy() { return Boolean(clinical && (reset || queue.length || decision || next || outstanding.size)) },
    get next() { return role === 'instructor' ? next : undefined },
    get applied() { return applied },
    submitClinical(command: ClinicalCommand, base: number) {
      // Slider drags can generate many equivalent supersessions. Only merge
      // adjacent overrides, never deliberate presses or changes of instance.
      const last = queue.at(-1)
      if (command.op === 'override' && last?.kind === 'clinical' && last.op === 'override' &&
          last.target === command.target && ready && !reset) return last.id
      if (!clinical || !ready || reset || outstanding.size >= 32) {
        clinical?.report('Action not sent · Check connection')
        return
      }
      const id = crypto.randomUUID()
      outstanding.add(id)
      queue.push({ ...command, id, kind: 'clinical', base })
      return id
    },
    resetClinical() {
      if (!clinical || role !== 'instructor' || !ready || reset) return Promise.resolve(false)
      reset = crypto.randomUUID()
      decision = undefined
      frozenCheckpoint = undefined
      return new Promise<boolean>(resolve => { resetResult = resolve })
    },
    submit(value: number, base: number) {
      if (clinical) return
      if (!ready || reset || !Number.isInteger(value) || value < 0 || value > 255 ||
          !Number.isSafeInteger(base) || base < 0 || outstanding.size >= 32) return
      const id = crypto.randomUUID()
      outstanding.add(id)
      queue.push({ id, kind: 'probe', value, base })
      return id
    },
    decide(id: string, accept: boolean, at: number) {
      if (clinical || role !== 'instructor' || !ready || decision || reset || !next || next.id !== id ||
          !Number.isFinite(at) || at < 0) return false
      decision = { id, accept, at }
      return true
    },
    reset() {
      if (clinical) return false
      if (role !== 'instructor' || !ready || reset) return false
      reset = crypto.randomUUID()
      decision = undefined
      return true
    },
  }
}
