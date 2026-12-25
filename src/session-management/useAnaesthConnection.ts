import { useEffect, useRef, useState } from 'react'
import { type AnaesthSnapshot, validSnapshot } from './anaesthSnapshot.mjs'
import { RoomError, roomRequest, type SimulationLink } from './simulationRoom'

type Status = { message: string; ready: boolean; ended?: boolean }
type Update = { sequence: number; snapshot?: AnaesthSnapshot }

export function useAnaesthConnection(link: SimulationLink | null, settings: AnaesthSnapshot,
  apply: (next: AnaesthSnapshot, initial: boolean) => void, pause: () => void) {
  const [status, setStatus] = useState<Status>({ message: 'Connecting…', ready: false })
  const current = useRef({ settings, apply, pause })
  current.current = { settings, apply, pause }

  useEffect(() => {
    if (!link) return
    return connectAnaesth(link, () => current.current, next => {
      setStatus(previous => previous.message === next.message && previous.ready === next.ready && previous.ended === next.ended
        ? previous : next)
    })
  }, [link])
  return link ? status : null
}

// Each connection owns a single request loop and one unacknowledged update.
export function connectAnaesth(link: SimulationLink, current: () => {
  settings: AnaesthSnapshot
  apply: (next: AnaesthSnapshot, initial: boolean) => void
  pause: () => void
}, onStatus: (status: Status) => void) {
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout>
  let sequence = 0
  let writer = ''
  let sent = ''
  let pending: AnaesthSnapshot | undefined
  let initial = true
  let running = false
  const instructor = link.role === 'instructor'
  const update = (message: string, ready = false, ended = false) => {
    onStatus({ message, ready, ended })
  }
  const stop = () => {
    running = false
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
        const reply = await request<{ sequence: number; candidate: string | null }>('publish', {
          room: link.room, session: link.session, writer, sequence: next, snapshot: pending,
        })
        if (signal.aborted) return
        if (reply.sequence !== next) throw new RoomError(409, 'Settings are out of date.')
        sequence = next
        if (pending) sent = JSON.stringify(pending)
        pending = undefined
        update(reply.candidate ? 'Connected: ' + reply.candidate : 'Waiting for candidate monitor', true)
      } else {
        const result = await request<Update & { online: boolean }>('follow', {
          room: link.room, claim: link.claim, sequence: running ? sequence : 0,
        })
        if (signal.aborted) return
        if (!result.online) {
          stop()
          update('Waiting for instructor · Paused')
          return
        }
        if (result.snapshot) {
          if (!validSnapshot(result.snapshot) || result.sequence < sequence) throw new RoomError(409, 'Incompatible simulator settings.')
          current().apply(result.snapshot, initial || !running)
          initial = false
          sequence = result.sequence
        } else if (!running || result.sequence !== sequence) {
          throw new RoomError(409, 'Unable to restore the current settings.')
        }
        running = true
        update('Instructor connected', true)
      }
    } catch (cause) {
      if (signal.aborted) return
      stop()
      if (cause instanceof RoomError && [401, 409, 410].includes(cause.status)) {
        update(cause.status === 410 ? 'Session ended or replaced. Return to the lobby.' : cause.message, false, true)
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
  return () => { controller.abort(); clearTimeout(timer) }
}
