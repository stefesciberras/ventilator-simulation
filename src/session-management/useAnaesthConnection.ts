import { useCallback, useEffect, useRef, useState } from 'react'
import { type AnaesthSnapshot, type CandidateSetting, validSnapshot, validSetting, settingValue } from './anaesthSnapshot.mjs'
import { applyVentilatorRequest } from '../edumon/EdumonVentilatorControl'
import { createInterventionChannel, type ExchangeReply, type InterventionAdapter } from './interventionChannel'
import { RoomError, roomRequest, type SimulationLink } from './simulationRoom'

type Status = { message: string; ready: boolean; ended?: boolean; requested?: CandidateSetting; revision?: number }
type Update = { sequence: number; snapshot?: AnaesthSnapshot; interventions?: ExchangeReply }

export function useAnaesthConnection(link: SimulationLink | null, settings: AnaesthSnapshot,
  apply: (next: AnaesthSnapshot, initial: boolean) => void, pause: () => void) {
  const [status, setStatus] = useState<Status>({ message: 'Connecting…', ready: false })
  const submit = useRef<((change: CandidateSetting) => void) | null>(null)
  const requestSetting = useCallback((change: CandidateSetting) => submit.current?.(change), [])
  const current = useRef({ settings, apply, pause })
  current.current = { settings, apply, pause }

  useEffect(() => {
    if (!link) return
    const connection = connectAnaesth(link, () => current.current, next => {
      setStatus(previous => previous.message === next.message && previous.ready === next.ready && previous.ended === next.ended &&
        previous.requested === next.requested && previous.revision === next.revision
        ? previous : next)
    })
    submit.current = connection.requestSetting
    return () => { submit.current = null; connection.disconnect() }
  }, [link])
  return link ? { ...status, requestSetting } : null
}

// Each connection owns a single request loop and one unacknowledged update.
export function connectAnaesth(link: SimulationLink, current: () => {
  settings: AnaesthSnapshot
  apply: (next: AnaesthSnapshot, initial: boolean) => void
  pause: () => void
}, onStatus: (status: Status) => void, adapter?: InterventionAdapter) {
  // Opt in only at the linked monitor boundary. No clinical adapter in this release.
  const interventions = adapter && createInterventionChannel(link.role, adapter)
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout>
  let sequence = 0
  let writer = ''
  let sent = ''
  let pending: AnaesthSnapshot | undefined
  let received: AnaesthSnapshot | undefined
  let proposal: { change: CandidateSetting; base: number } | undefined
  // The native controls stay responsive. Coalesce successive slider inputs
  // before the next poll and retain only the latest value per setting.
  const queued = new Map<CandidateSetting['setting'], CandidateSetting>()
  let notice = ''
  let noticeUntil = 0
  let initial = true
  let running = false
  const instructor = link.role === 'instructor'
  const update = (message: string, ready = false, ended = false) => {
    onStatus({ message, ready, ended, requested: proposal?.change ?? queued.values().next().value, revision: sequence })
  }
  const stop = () => {
    running = false
    interventions?.suspend()
    proposal = undefined
    queued.clear()
    received = undefined
    notice = ''
    if (!instructor) current().pause()
  }
  const request = async <T,>(action: string, body: object, auth = false) => {
    const active = new AbortController()
    const abort = () => active.abort()
    const timeout = setTimeout(abort, 3500)
    signal.addEventListener('abort', abort, { once: true })
    try {
      return await roomRequest<T>(action, body, auth, active.signal)
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }

  async function poll() {
    if (signal.aborted) return
    let delay = 700
    try {
      if (link.role === 'instructor') {
        if (!writer) {
          const result = await request<Update & { writer: string }>('attach', { session: link.session }, true)
          if (signal.aborted) return
          writer = result.writer
          sequence = result.sequence
          if (result.snapshot) {
            if (!validSnapshot(result.snapshot)) throw new RoomError(409, 'Incompatible simulator settings.')
            current().apply(result.snapshot, true)
            sent = JSON.stringify(result.snapshot)
            return
          }
        }
        // Keep the exact payload until acknowledged, including after a lost response.
        if (!pending && JSON.stringify(current().settings) !== sent) pending = current().settings
        const next = sequence + (pending ? 1 : 0)
        const reply = await request<Update & { candidate: string | null; change?: CandidateSetting }>('publish', {
          room: link.room, session: link.session, writer, sequence: next, snapshot: pending, interventions: interventions?.request(),
        })
        if (signal.aborted) return
        if (reply.sequence !== next) throw new RoomError(409, 'Settings are out of date.')
        sequence = next
        // An instructor edit during the request wins over any earlier proposal.
        if (!pending && validSetting(reply.change, current().settings) && JSON.stringify(current().settings) === sent) {
          const settings = current().settings
          current().apply({ ...settings, patient: applyVentilatorRequest(settings.patient, reply.change) }, false)
        }
        if (pending) sent = JSON.stringify(pending)
        pending = undefined
        interventions?.receive(reply.interventions)
        update(reply.candidate ? 'Connected: ' + reply.candidate : 'Waiting for candidate monitor', true)
      } else {
        if (!proposal && received) {
          for (const change of queued.values()) {
            queued.delete(change.setting)
            if (!validSetting(change, received) || settingValue(received, change.setting) === change.value) continue
            proposal = { change, base: sequence }
            break
          }
        }
        const outgoing = proposal
        const result = await request<Update & { online: boolean; pending?: boolean }>('follow', {
          room: link.room, claim: link.claim, sequence: running ? sequence : 0, ...outgoing, interventions: interventions?.request(),
        })
        if (signal.aborted) return
        if (!result.online) {
          stop()
          update('Waiting for instructor · Paused')
          return
        }
        if (result.snapshot) {
          if (!validSnapshot(result.snapshot) || result.sequence < sequence) throw new RoomError(409, 'Incompatible simulator settings.')
          received = result.snapshot
          sequence = result.sequence
        } else if (!running || result.sequence !== sequence) {
          throw new RoomError(409, 'Unable to restore the current settings.')
        }
        let rejected = false
        if (proposal && (proposal.base !== sequence || (outgoing === proposal && !result.pending))) {
          const { setting, value } = proposal.change
          const accepted = result.snapshot && settingValue(result.snapshot, setting) === value
          rejected = !accepted
          if (rejected) queued.clear()
          notice = accepted ? (setting === 'fio2' ? 'FiO₂ ' + value + '%' : setting === 'peep' ? 'PEEP ' + value + ' cmH₂O' : 'Ventilator setting') + ' applied'
            : 'Settings changed · Try again'
          noticeUntil = Date.now() + 3000
          proposal = undefined
        }
        if (received && (result.snapshot || rejected)) {
          // A newer instructor edit takes precedence, including when a
          // proposal was rejected without another snapshot being returned.
          let next = received
          for (const change of queued.values()) {
            if (validSetting(change, next)) next = { ...next, patient: applyVentilatorRequest(next.patient, change) }
          }
          current().apply(next, initial || !running)
          initial = false
        }
        running = true
        interventions?.receive(result.interventions)
        update(proposal || queued.size ? 'Awaiting instructor…' : Date.now() < noticeUntil ? notice : 'Instructor connected', true)
      }
    } catch (cause) {
      if (signal.aborted) return
      stop()
      if (cause instanceof RoomError && [401, 409, 410].includes(cause.status)) {
        update(cause.status === 410 ? 'Session ended or replaced. Return to the lobby.' : cause.message, false, true)
        interventions?.close()
        controller.abort()
      } else {
        update('Reconnecting…' + (instructor ? '' : ' Paused'))
        delay = 1500
      }
    } finally {
      if (!signal.aborted) timer = setTimeout(poll, delay)
    }
  }
  // A Strict Mode mount/unmount must not claim the instructor channel twice.
  timer = setTimeout(poll, 0)
  return {
    interventions,
    disconnect() { controller.abort(); clearTimeout(timer); interventions?.close() },
    requestSetting(change: CandidateSetting) {
      if (instructor || signal.aborted || !running || !received || !validSetting(change, current().settings)) return
      if (!proposal && !queued.size && settingValue(received, change.setting) === change.value) return
      queued.set(change.setting, change)
      update('Sending setting…', true)
    },
  }
}
