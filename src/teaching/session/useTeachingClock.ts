import { useEffect, useMemo, useRef, useState } from 'react'
import { CLOCK_REFRESH_MS, createSessionClock, validClock, type ClockAnchor } from '../../core/sessionClock.mjs'
import type { LiveRuntimeMode, LoppjuSimSessionRole } from '../../core/runtimeModes'
import { updateTeachingSession } from '../../session/supabase'
import type { SharedTeachingSessionRow } from './types'

export type TeachingAnchor = ClockAnchor & { originMs: number; mode: LiveRuntimeMode }
type Controls = {
  pause: (paused: boolean) => void
  speed: (speed: ClockAnchor['speed']) => void
  restore: (elapsedMs: number) => void
}
type TeachingTiming = {
  session: SharedTeachingSessionRow | null
  role: LoppjuSimSessionRole
  mode: TeachingAnchor['mode']
  elapsedMs: number
  originMs: number
  paused: boolean
  speed: ClockAnchor['speed']
  connected: boolean
  members: number
  resetToken?: string | null
  live?: TeachingAnchor
  controls: Controls
}

// A sparse reference on the existing session row. The local MV transport
// also carries a reference on its existing snapshots, not a second ticker.
export function useTeachingClock(input: TeachingTiming) {
  const { session, role, mode, originMs, speed, paused, live, connected, members } = input
  const sessionId = session?.id
  const latest = useRef(input)
  latest.current = input
  const follower = useMemo(() => createSessionClock(), [sessionId, role])
  const [publication, setPublication] = useState<{ sessionId: string; clock: TeachingAnchor }>()
  const published = publication?.sessionId === sessionId ? publication?.clock : undefined
  const reset = useRef(input.resetToken)
  const restored = useRef<string | undefined>(undefined)
  const [restoredSession, setRestoredSession] = useState<string>()
  const incoming = live ?? session?.session_clock
  const received = useRef<{ follower: typeof follower; cloudRevision: number; live?: TeachingAnchor } | undefined>(undefined)

  useEffect(() => {
    if (!sessionId || role !== 'instructor') {
      restored.current = undefined
      setRestoredSession(undefined)
      setPublication(undefined)
      return
    }
    const previous = latest.current.session?.session_clock
    if (restored.current !== sessionId) {
      restored.current = sessionId
      if (validClock(previous)) {
        const { controls } = latest.current
        setRestoredSession(sessionId)
        controls.restore(previous.elapsedMs)
        controls.pause(previous.paused)
        controls.speed(previous.speed)
        // Let React commit the recovered state before taking the first sample.
        return
      }
    }
    const publish = () => {
      const current = latest.current
      const stored = current.session?.session_clock
      const resetChanged = reset.current !== current.resetToken
      reset.current = current.resetToken
      setPublication(publication => {
        const old = publication?.sessionId === sessionId ? publication.clock : undefined
        const prior = old ?? stored
        const clock: TeachingAnchor = {
          elapsedMs: current.elapsedMs, originMs: current.originMs, speed: current.speed,
          paused: current.paused, mode: current.mode,
          generation: (prior?.generation ?? 0) + (prior && (resetChanged || prior.originMs !== current.originMs) ? 1 : 0),
          revision: Math.max(old?.revision ?? 0, stored?.revision ?? 0) + 1,
        }
        return { sessionId, clock }
      })
    }
    publish()
    if (paused) return
    const timer = window.setInterval(publish, CLOCK_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [sessionId, role, mode, originMs, speed, paused, members, connected, restoredSession, input.resetToken])

  useEffect(() => {
    // Drop-in compatibility with schemas without the optional recovery field.
    if (!sessionId || role !== 'instructor' || !published || !session || !('session_clock' in session)) return
    void updateTeachingSession(sessionId, { session_clock: published }).catch(() => {
      // The next sparse sample retries; never replace the local instructor clock.
    })
  }, [published, role, sessionId])

  useEffect(() => {
    if (role !== 'candidate') return
    const { controls } = latest.current
    if (!connected) {
      follower.suspend()
      controls.pause(true)
      return
    }
    if (!validClock(incoming) || incoming.mode !== mode) return
    // A transport sequence is not a database revision. Order each stream
    // independently and issue one local revision for the active timeline.
    if (received.current?.follower !== follower) received.current = { follower, cloudRevision: 0 }
    const cursor = received.current
    if (live ? cursor.live === live : incoming.revision <= cursor.cloudRevision) return
    const next = { ...incoming, revision: (follower.anchor?.revision ?? 0) + 1 }
    const resetCase = follower.anchor && next.generation > follower.anchor.generation
    if (!follower.receive(next)) return
    if (resetCase && mode === 'simulation') controls.restore(incoming.elapsedMs)
    if (live) {
      cursor.live = live
      cursor.cloudRevision = Math.max(cursor.cloudRevision, session?.session_clock?.revision ?? 0)
    }
    else cursor.cloudRevision = incoming.revision
    controls.pause(incoming.paused)
    controls.speed(incoming.speed)
  }, [role, incoming, follower, mode, connected, live, session?.session_clock?.revision])

  return { follower, published }
}
