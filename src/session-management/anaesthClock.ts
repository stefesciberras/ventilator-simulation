import { clockDue, validClock, type ClockAnchor, type SessionClock } from '../core/sessionClock.mjs'
import type { AnaesthSnapshot } from './anaesthSnapshot.mjs'

export type AnaesthClock = {
  read: () => number
  restore: (seconds: number) => void
  follower: SessionClock
}

type ClockReply = { clock?: ClockAnchor; clockRequested?: boolean; clockRevision?: number; clockGeneration?: number }

// The poll loop owns the lifetime of these cursors. Clock samples do not
// increase the patient sequence or invalidate any pending ventilator change.
export function anaesthClockChannel(timing: AnaesthClock, now = () => performance.now()) {
  let confirmed: ClockAnchor | undefined
  let generation = 0
  let waiting = false
  let requested = false
  let sentAt = 0
  let pending: ClockAnchor | undefined
  return {
    attach(reply: ClockReply) {
      if (!validClock(reply.clock)) return
      confirmed = reply.clock
      generation = confirmed.generation
      timing.restore(confirmed.elapsedMs / 1000)
      requested = true
    },
    publish(settings: AnaesthSnapshot, recovering: boolean) {
      if (recovering) return undefined
      if (pending) return pending
      const state = { generation, speed: settings.speed, paused: settings.paused }
      if (!requested && !clockDue(confirmed, state, now() - sentAt)) return undefined
      sentAt = now()
      pending = { ...state, revision: (confirmed?.revision ?? 0) + 1, elapsedMs: timing.read() * 1000 }
      return pending
    },
    acknowledge(reply: ClockReply) {
      generation = reply.clockGeneration ?? generation
      requested = Boolean(reply.clockRequested)
      if (pending && reply.clockRevision === pending.revision) confirmed = pending
      pending = undefined
    },
    follow(running: boolean) {
      return running ? timing.follower.anchor?.revision ?? 0 : 0
    },
    receive(reply: ClockReply, roundTripMs: number, fresh: boolean) {
      const anchor = reply.clock
      if (!validClock(anchor)) return !waiting
      if (timing.follower.receive(anchor, Math.min(500, roundTripMs / 2))) {
        waiting = false
        if (fresh) timing.restore(anchor.elapsedMs / 1000)
      }
      return !waiting
    },
    suspend() {
      waiting = Boolean(timing.follower.anchor)
      timing.follower.suspend()
      requested = true
      pending = undefined
    },
  }
}
