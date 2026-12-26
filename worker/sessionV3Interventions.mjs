// Optional, versioned exchange inside the existing V3 publish/follow transaction.
// Only an inert probe is supported. Never accept clinical data or an actor from a client.
const version = 1
const maxRecords = 512
const maxPending = 32
const batchSize = 16
const id = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
const count = n => Number.isSafeInteger(n) && n >= 0
const fields = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(k => allowed.includes(k))

export function validExchange(input, instructor) {
  if (!fields(input, ['v', 'scope', 'after', 'submit', 'decide', 'reset', 'watch']) || input.v !== version ||
      !count(input.after)) return false
  const { scope, submit, decide, reset } = input
  if (scope === undefined) return input.after === 0 && !submit && !decide && !reset && Object.keys(input).length === 2
  if (!fields(scope, ['session', 'epoch', 'generation', 'device']) || !id(scope.session) ||
      !count(scope.epoch) || !count(scope.generation) || !id(scope.device)) return false
  if (submit !== undefined && (!fields(submit, ['id', 'kind', 'value', 'base']) ||
      !id(submit.id) || submit.kind !== 'probe' || !count(submit.value) || submit.value > 255 || !count(submit.base))) return false
  if (decide !== undefined && (!instructor || !fields(decide, ['id', 'accept', 'at']) ||
      !id(decide.id) || typeof decide.accept !== 'boolean' || !Number.isFinite(decide.at) || decide.at < 0)) return false
  if (input.watch !== undefined && !id(input.watch)) return false
  if (reset !== undefined && (!instructor || !id(reset) || submit !== undefined || decide !== undefined)) return false
  return true
}

function pending(log) {
  return log.records.filter(entry => !entry.sequence && !entry.rejection)
}

function rejectPending(log, reason, actor) {
  for (const entry of pending(log)) {
    if (!actor || entry.actor === actor) entry.rejection = reason
  }
}

// The attachment generation and reset generation are independent of settings
// revision and invitation revision. Keep committed receipts until room expiry.
export function fenceInterventions(room, actor) {
  const log = room.interventions
  if (!log) return
  rejectPending(log, 'disconnected', actor === 'instructor' ? undefined : actor)
  if (actor === 'instructor') log.epoch++
  const peer = actor === 'instructor' ? room.controller : room.candidate
  if (peer) delete peer.interventions
}

function sameScope(a, b) {
  return a.session === b.session && a.epoch === b.epoch && a.generation === b.generation && a.device === b.device
}

function receipt(record) {
  return { id: record.id, sequence: record.sequence, rejection: record.rejection,
    pending: !record.rejection && !record.sequence }
}

function decideHead(log, decision, settingsRevision) {
  const entry = log.records.find(e => e.id === decision.id)
  if (!entry || entry.generation !== log.generation) return { error: 'unknown-command' }
  if (entry.rejection) return receipt(entry)
  if (entry.sequence) return decision.accept && decision.at === entry.at ? receipt(entry) : { error: 'decision-conflict' }
  if (entry !== pending(log)[0]) return { error: 'out-of-order' }
  if (entry.base !== settingsRevision) entry.rejection = 'stale-settings'
  else if (!decision.accept) entry.rejection = 'declined'
  else {
    entry.sequence = ++log.head
    entry.at = decision.at
  }
  return receipt(entry)
}

function submitProbe(log, scope, actor, command, revision) {
  const prior = log.records.find(e => e.id === command.id)
  if (prior) {
    if (prior.device !== scope.device || prior.epoch !== scope.epoch || prior.generation !== scope.generation ||
        prior.base !== command.base || prior.value !== command.value) return { error: 'id-conflict' }
    return receipt(prior)
  }
  if (log.resets.includes(command.id)) return { error: 'id-conflict' }
  if (log.records.length + log.resets.length >= maxRecords) return { error: 'journal-full' }
  if (pending(log).length >= maxPending) return { error: 'queue-full' }
  const record = { ...command, actor, device: scope.device, epoch: scope.epoch, generation: scope.generation }
  if (command.base !== revision) record.rejection = 'stale-settings'
  log.records.push(record)
  return receipt(record)
}

export function exchange(room, request, actor) {
  if (!request) return undefined
  const host = actor === 'instructor'
  const peer = host ? room.controller : room.candidate
  const log = room.interventions ??= { session: crypto.randomUUID(), epoch: 1, generation: 0, head: 0, records: [], resets: [] }
  const cursor = peer.interventions ??= { device: crypto.randomUUID(), acknowledged: 0, delivered: 0 }
  const scope = { session: log.session, epoch: log.epoch, generation: log.generation, device: cursor.device }
  const { submit, decide, reset, after } = request
  const fresh = request.scope === undefined
  if (fresh) {
    cursor.acknowledged = cursor.delivered = 0
  } else if (!sameScope(scope, request.scope)) {
    // A lost reset reply may be retried with exactly the original scope and ID.
    if (reset && log.lastReset?.id === reset && sameScope(log.lastReset.scope, request.scope) &&
        scope.device === request.scope.device && scope.epoch === request.scope.epoch) {
      return { v: version, scope, reset, head: log.head, entries: [] }
    }
    return { v: version, scope, error: 'stale-scope' }
  }
  if (after > cursor.delivered || after < cursor.acknowledged) return { v: version, scope, error: 'invalid-cursor' }
  cursor.acknowledged = after
  const reply = { v: version, scope }
  if (reset) {
    if (log.resets.includes(reset) || log.records.some(e => e.id === reset)) return { ...reply, error: 'id-conflict' }
    if (log.records.length + log.resets.length >= maxRecords) return { ...reply, error: 'journal-full' }
    log.resets.push(reset)
    rejectPending(log, 'reset')
    log.lastReset = { id: reset, scope: { ...scope } }
    scope.generation = ++log.generation
    log.head = 0
    for (const participant of [room.controller, room.candidate]) {
      if (participant?.interventions) {
        participant.interventions.acknowledged = participant.interventions.delivered = 0
      }
    }
    reply.reset = reset
  } else {
    if (decide) reply.decision = decideHead(log, decide, room.sequence)
    if (submit) reply.submission = submitProbe(log, scope, actor, submit, room.sequence)
  }
  if (request.watch) {
    const watched = log.records.find(e => e.id === request.watch && e.device === scope.device)
    if (watched?.rejection) reply.rejected = receipt(watched)
  }
  reply.head = log.head
  reply.entries = log.records.filter(entry => entry.generation === log.generation && entry.sequence > cursor.acknowledged)
    .slice(0, batchSize)
  cursor.delivered = Math.max(cursor.delivered, reply.entries.at(-1)?.sequence ?? 0)
  if (host) reply.next = pending(log)[0]
  return reply
}
