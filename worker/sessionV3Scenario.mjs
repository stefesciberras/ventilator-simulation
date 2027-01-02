import { signedCaseMedia } from '../src/session-management/scenarioMedia.mjs'
import { publishDisplay, validDisplayRequest } from './sessionV3Display.mjs'
import { settingPath, settingValue } from '../src/session-management/anaesthSnapshot.mjs'

const count = x => Number.isSafeInteger(x) && x >= 0
const id = x => typeof x === 'string' && x.length > 0 && x.length <= 160
const text = x => typeof x === 'string' && x.length <= 8192
const fields = (x, keys) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k => keys.includes(k))
export const same = (a, b) => a?.scope === b?.scope && a?.generation === b?.generation && a?.runId === b?.runId && a?.visit === b?.visit

// Only a presentation crosses the role boundary. Never relay an authored
// document, private notes, correct option, explanation or clinical payload.
export function validScenario(input, host) {
  if (!fields(input, host ? ['scope','generation','runId','visit','revision','view','monitoring','mediaUrl']
    : ['scope','generation','runId','visit','optionId','media']) ||
    !id(input.scope) || !id(input.runId) || !count(input.generation) || !count(input.visit) || !input.visit) return false
  if (!host) return input.media === undefined ? id(input.optionId) :
    input.optionId === undefined && ['acknowledged', 'ended', 'retry'].includes(input.media)
  if (!count(input.revision) || !input.revision) return false
  if (input.mediaUrl !== undefined) return input.view === undefined && input.monitoring === undefined &&
    (input.mediaUrl === null || signedCaseMedia(input.mediaUrl))
  if (input.view === null) return input.monitoring === undefined
  const v = input.view
  if (!fields(v, ['name','stage','number','total','complete','question','answered','mediaAcknowledged','media','mediaEnded']) ||
    !text(v.name) || !text(v.stage) || !count(v.number) || !v.number || !count(v.total) || v.total < v.number ||
    typeof v.complete !== 'boolean' || typeof v.mediaAcknowledged !== 'boolean') return false
  if (input.monitoring !== undefined && !validDisplayRequest({ scope: input.scope, generation: input.generation,
    revision: 1, changes: input.monitoring })) return false
  if (v.media !== undefined) return v.question === undefined && v.answered === undefined &&
    fields(v.media, ['title', 'kind']) && text(v.media.title) && ['image','video'].includes(v.media.kind) &&
    typeof v.mediaEnded === 'boolean' && (!v.mediaEnded || v.media.kind === 'video')
  if (v.mediaEnded !== undefined || v.mediaAcknowledged) return false
  const q = v.question
  if (!q) return q === undefined && v.answered === undefined
  return fields(q, ['title','body','options']) && text(q.title) && text(q.body) &&
    Array.isArray(q.options) && q.options.length >= 1 && q.options.length <= 32 &&
    q.options.every(o => fields(o, ['id','text']) && id(o.id) && text(o.text)) &&
    (v.answered === undefined || q.options.some(o => o.id === v.answered))
}

export function followScenario(room, input, delivery) {
  const state = room.scenario
  if (!state?.view || state.scope !== room.candidateDisplay?.scope || state.generation !== room.candidateDisplay?.generation) return
  if (!room.snapshot?.paused && input && same(input, state) && !state.view.complete) {
    if (input.media && state.view.media && delivery?.url && !state.mediaResponse &&
        (input.media === 'ended' ? state.view.media.kind === 'video' && !state.view.mediaEnded :
          input.media === 'acknowledged' && !state.view.mediaAcknowledged)) state.mediaResponse = input.media
    if (input.optionId && !state.view.answered && state.view.question?.options.some(o => o.id === input.optionId))
      state.answer ??= input.optionId
  }
  const { scope, generation, runId, visit, revision, view, answer, mediaResponse } = state
  return { scope, generation, runId, visit, revision, view, answer, mediaResponse }
}

// Capture accepted changes before the regular publish clears the proposal.
export function scenarioSettings(room, snapshot, now) {
  const state = room.scenario
  if (!state?.view || state.view.complete || !room.snapshot) return
  const change = room.candidate?.change
  const accepted = change && room.candidate.monitorUntil > now && room.controller?.until > now &&
    settingValue(snapshot, change.setting) === change.value ? change.setting : undefined
  for (const [field, values] of Object.entries(snapshot.patient)) {
    const before = room.snapshot.patient[field]
    if (JSON.stringify(before) === JSON.stringify(values)) continue
    const keys = values && typeof values === 'object' ? Object.keys(values).filter(k => before?.[k] !== values[k]) : ['']
    for (const key of keys) {
      const path = ['patient', field, key].filter(Boolean).join('.')
      const actor = accepted && path === settingPath(accepted) ? 'candidate' : 'instructor'
      if (!state.settings.some(s => s.path === path && s.actor === actor)) state.settings.push({ path, actor })
    }
  }
}

export function publishScenario(room, input, now) {
  const display = room.candidateDisplay
  const log = room.interventions
  if (!display || display.generation !== log?.generation || !log.catalogue ||
      room.scenario?.scope !== display.scope) delete room.scenario
  const current = room.scenario
  if (input && input.mediaUrl === undefined && display && log?.catalogue && input.scope === display.scope && input.generation === log.generation &&
      room.candidate?.monitorUntil > now && (!current || input.revision === current.revision + 1) &&
      (current?.runId === input.runId ? input.visit >= current.visit && input.visit <= current.visit + 1 : input.visit === 1)) {
    const entry = !same(current, input)
    if (!entry && input.view && (current.view?.media || input.view.media) &&
        (!current.view?.media || !input.view.media || current.view.media.kind !== input.view.media.kind ||
          current.view.media.title !== input.view.media.title || (current.view.mediaAcknowledged && !input.view.mediaAcknowledged) ||
          (current.view.mediaEnded && !input.view.mediaEnded))) return
    if (entry && input.monitoring) publishDisplay(room, { scope: display.scope, generation: display.generation,
      revision: display.revision + 1, changes: input.monitoring }, now)
    const { monitoring, ...frame } = input
    room.scenario = { ...frame, head: entry ? log.head : current.head, settings: entry ? [] : current.settings,
      answer: entry || frame.view?.answered ? undefined : current.answer,
      mediaResponse: entry || !frame.view || (current.mediaResponse === 'ended' ? frame.view.mediaEnded : frame.view.mediaAcknowledged)
        ? undefined : current.mediaResponse }
  }
  const state = room.scenario
  if (!state) return
  const actions = state.view && !state.view.complete ? log.records.filter(r => r.generation === log.generation &&
    r.sequence > state.head && r.kind === 'clinical' && ['pulse','start'].includes(r.op))
    .map(({ actor, action, sequence }) => ({ actor, action, sequence })) : []
  return { ...state, actions }
}
