// Optional, versioned exchange inside the existing V3 publish/follow transaction.
// v1 remains probe-only. v2 carries catalogue references, never client-supplied
// effects, arbitrary patches or a claimed role. The instructor decides each head.
const version = 1
const maxRecords = 512
const maxPending = 32
const batchSize = 16
const id = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
const count = n => Number.isSafeInteger(n) && n >= 0
const fields = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj) &&
  Object.keys(obj).every(k => allowed.includes(k))

const time = value => Number.isFinite(value) && value >= 0
const level = value => [0.65, 1, 1.35].includes(value)
const targets = ['haemodynamics.heartRate', 'haemodynamics.meanArterialPressure', 'respiration.drive', 'anaesthesia.hypnoticEffect']

function validClinical(command, instructor) {
  if (!command || !id(command.id) || command.kind !== 'clinical' || !count(command.base)) return false
  const keys = ['kind', 'id', 'base', 'op']
  if (command.op === 'override') return instructor && fields(command, [...keys, 'target']) && targets.includes(command.target)
  if (typeof command.action !== 'string' || !command.action.length || command.action.length > 160) return false
  if (command.op === 'grant') return instructor && fields(command, [...keys, 'action', 'allowed']) && typeof command.allowed === 'boolean'
  if (!fields(command, [...keys, 'action', 'intensity', 'instance', 'version']) || !level(command.intensity)) return false
  if (['start', 'pulse', 'select'].includes(command.op)) return command.instance === null && command.version === 0
  return ['stop', 'level'].includes(command.op) && id(command.instance) && count(command.version) && command.version > 0
}

function validCheckpoint(state, after) {
  if (!fields(state, ['position', 'at', 'effects', 'toggles', 'counter', 'selections', 'grants', 'bisIndex', 'bisSample']) ||
      (state.bisIndex !== undefined && (!time(state.bisIndex) || state.bisIndex > 100)) ||
      state.position !== after || !time(state.at) || !count(state.counter)) return false
  const bis = state.bisSample
  if (bis !== undefined && (!fields(bis, ['index', 'displayed', 'time', 'phase', 'jitter']) ||
      bis.index !== state.bisIndex || !time(bis.index) || !count(bis.displayed) || bis.displayed > 100 ||
      !time(bis.time) || bis.time > state.at + 1e-8 || !time(bis.phase) || bis.phase >= 0.75 ||
      !Number.isFinite(bis.jitter) || Math.abs(bis.jitter) > 7)) return false
  const rows = (items, size, check) => Array.isArray(items) && items.length <= 2048 &&
    items.every(row => Array.isArray(row) && row.length === size && count(row[0]) && check(row))
  return rows(state.effects, 6, ([, effect, serial, intensity, start, stop]) =>
    count(effect) && count(serial) && serial > 0 && serial <= state.counter && level(intensity) &&
    time(start) && start <= state.at && (stop === null || (time(stop) && stop >= start && stop <= state.at))) &&
    rows(state.toggles, 5, ([, intensity, start, instance, revision]) =>
      level(intensity) && time(start) && start <= state.at && id(instance) && count(revision) && revision > 0) &&
    rows(state.selections, 2, ([, intensity]) => level(intensity)) &&
    Array.isArray(state.grants) && state.grants.length <= 2048 && state.grants.every(count) &&
    new TextEncoder().encode(JSON.stringify(state)).length <= 48000
}

export function validExchange(input, instructor) {
  const clinical = input?.v === 2
  const keys = ['v', 'scope', 'after', 'submit', 'decide', 'reset', 'watch']
  if (!fields(input, clinical ? [...keys, 'catalogue', 'checkpoint'] : keys) ||
      (!clinical && input.v !== version) || !count(input.after)) return false
  if (clinical && (typeof input.catalogue !== 'string' || !/^[a-f0-9]{64}$/.test(input.catalogue))) return false
  const { scope, submit, decide, reset } = input
  if (scope === undefined) return input.after === 0 && Object.keys(input).length === (clinical ? 3 : 2)
  if (clinical && (input.checkpoint !== undefined && (!instructor || !validCheckpoint(input.checkpoint, input.after)) ||
      (decide?.accept && !input.checkpoint))) return false
  if (!fields(scope, ['session', 'epoch', 'generation', 'device']) || !id(scope.session) ||
      !count(scope.epoch) || !count(scope.generation) || !id(scope.device)) return false
  if (submit !== undefined && (clinical ? !validClinical(submit, instructor) :
      (!fields(submit, ['id', 'kind', 'value', 'base']) || !id(submit.id) || submit.kind !== 'probe' ||
        !count(submit.value) || submit.value > 255 || !count(submit.base)))) return false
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
  // Clinical gestures have their own instance/version checks. A concurrent
  // ventilator edit must not consume or invalidate a real button press.
  if (entry.kind === 'probe' && entry.base !== settingsRevision) entry.rejection = 'stale-settings'
  else if (!decision.accept) entry.rejection = 'declined'
  else {
    entry.sequence = ++log.head
    entry.at = decision.at
  }
  return receipt(entry)
}

function submitCommand(log, scope, actor, command, revision, paused) {
  const prior = log.records.find(e => e.id === command.id)
  if (prior) {
    if (prior.device !== scope.device || prior.epoch !== scope.epoch || prior.generation !== scope.generation ||
        prior.actor !== actor || prior.kind !== command.kind ||
        Object.keys(command).some(key => prior[key] !== command[key]) || prior.op !== command.op) return { error: 'id-conflict' }
    return receipt(prior)
  }
  if (log.resets.includes(command.id)) return { error: 'id-conflict' }
  if (log.records.length + log.resets.length >= maxRecords) return { error: 'journal-full' }
  if (pending(log).length >= maxPending) return { error: 'queue-full' }
  const record = { ...command, actor, device: scope.device, epoch: scope.epoch, generation: scope.generation }
  if (paused) record.rejection = 'session-paused'
  else if (command.kind === 'probe' && command.base !== revision) record.rejection = 'stale-settings'
  log.records.push(record)
  return receipt(record)
}

export function exchange(room, request, actor) {
  if (!request) return undefined
  const host = actor === 'instructor'
  const peer = host ? room.controller : room.candidate
  const log = room.interventions ??= { session: crypto.randomUUID(), epoch: 1, generation: 0, head: 0, records: [], resets: [] }
  const clinical = request.v === 2
  if (clinical && host && !log.catalogue && log.records.length === 0 && log.resets.length === 0)
    log.catalogue = request.catalogue
  const cursor = peer.interventions ??= { device: crypto.randomUUID(), acknowledged: 0, delivered: 0 }
  const scope = { session: log.session, epoch: log.epoch, generation: log.generation, device: cursor.device }
  const { submit, decide, reset, after } = request
  if (clinical && !log.catalogue) return { v: request.v, scope, error: 'waiting-for-catalogue' }
  if (clinical ? log.catalogue !== request.catalogue : Boolean(log.catalogue)) {
    delete cursor.catalogue
    return { v: request.v, scope, error: 'catalogue-mismatch' }
  }
  const fresh = request.scope === undefined
  if (fresh) {
    cursor.acknowledged = cursor.delivered = 0
  } else if (!sameScope(scope, request.scope)) {
    // A lost reset reply may be retried with exactly the original scope and ID.
    if (reset && log.lastReset?.id === reset && sameScope(log.lastReset.scope, request.scope) &&
        scope.device === request.scope.device && scope.epoch === request.scope.epoch) {
      return { v: request.v, scope, reset, head: log.head, entries: [], checkpoint: log.checkpoint, catalogue: log.catalogue }
    }
    return { v: request.v, scope, error: 'stale-scope' }
  }
  if (after > cursor.delivered || after < cursor.acknowledged) return { v: request.v, scope, error: 'invalid-cursor' }
  cursor.acknowledged = after
  const reply = { v: request.v, scope }
  // An uncommitted proposal must not become a new intervention after a pause.
  // Already accepted records remain available for normal recovery.
  const paused = clinical && room.snapshot?.paused === true
  if (paused) rejectPending(log, 'session-paused')
  if (clinical) {
    cursor.catalogue = log.catalogue
    reply.catalogue = log.catalogue
  }
  if (clinical && request.checkpoint) {
    const checkpoint = request.checkpoint
    const retry = request.decide && log.records.some(e => e.id === request.decide.id && e.sequence === log.head &&
      e.generation === log.generation && e.at === request.decide.at && request.decide.accept)
    if (retry && after === log.head - 1) {
      // The write won but the response was lost. Keep the durable checkpoint.
    } else if (after !== log.head || checkpoint.at < (log.checkpoint?.at ?? 0) ||
        checkpoint.at < (log.lastAt ?? 0)) return { ...reply, error: 'stale-checkpoint' }
    else if (log.checkpoint?.bisSample && (!checkpoint.bisSample ||
      checkpoint.bisSample.time < log.checkpoint.bisSample.time)) {
      // A newer clinical checkpoint may carry an older measurement. Update
      // the clinical state without rewinding the last accepted BIS sample.
      log.checkpoint = { ...checkpoint, bisIndex: log.checkpoint.bisIndex, bisSample: log.checkpoint.bisSample }
    } else log.checkpoint = checkpoint
  }
  if (clinical && fresh) {
    if (log.head && !log.checkpoint) return { ...reply, error: 'missing-checkpoint' }
    reply.checkpoint = log.checkpoint
    cursor.acknowledged = cursor.delivered = log.checkpoint?.position ?? 0
  }
  if (reset) {
    if (log.resets.includes(reset) || log.records.some(e => e.id === reset)) return { ...reply, error: 'id-conflict' }
    if (log.records.length + log.resets.length >= maxRecords) return { ...reply, error: 'journal-full' }
    log.resets.push(reset)
    rejectPending(log, 'reset')
    log.lastReset = { id: reset, scope: { ...scope } }
    scope.generation = ++log.generation
    log.head = 0
    delete log.lastAt
    if (log.checkpoint) {
      delete log.checkpoint.bisIndex
      delete log.checkpoint.bisSample
      log.checkpoint = { ...log.checkpoint, position: 0, counter: 0, effects: [], toggles: [], selections: [] }
    }
    for (const participant of [room.controller, room.candidate]) {
      if (participant?.interventions) {
        participant.interventions.acknowledged = participant.interventions.delivered = 0
      }
    }
    reply.reset = reset
  } else {
    if (decide) {
      const other = room.candidate
      const incompatible = clinical && other?.monitorUntil > Date.now() && other.interventions?.catalogue !== log.catalogue
      const proposal = pending(log)[0]
      if (clinical && decide.accept && decide.at !== request.checkpoint.at)
        reply.decision = { error: 'stale-decision' }
      else if (incompatible && proposal?.id === decide.id) {
        proposal.rejection = 'candidate-library-not-verified'
        reply.decision = receipt(proposal)
      } else {
        reply.decision = decideHead(log, decide, room.sequence)
        if (clinical && reply.decision.sequence === log.head) log.lastAt = decide.at
      }
    }
    if (submit) {
      // Keep the durable value below its storage bound without evicting retry IDs.
      const bytes = clinical ? new TextEncoder().encode(JSON.stringify(log.records)).length : 0
      if (clinical && bytes > 68000 && !log.records.some(e => e.id === submit.id))
        reply.submission = { error: 'journal-full' }
      else reply.submission = submitCommand(log, scope, actor, submit, room.sequence, paused)
    }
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
