import { validClock, projectClock } from '../src/core/sessionClock.mjs'

// A clock sample is part of an authenticated publish, never a setting or
// intervention. A new instructor page starts at the last confirmed sample,
// not a projection through the time the instructor was absent.
export function readClock(room, now, recovering = false) {
  const anchor = room.clock
  if (!anchor) return undefined
  if (recovering) {
    const checkpoint = room.interventions?.checkpoint
    return { ...anchor, elapsedMs: Math.max(anchor.elapsedMs, (checkpoint?.at ?? 0) * 1000),
      generation: room.interventions?.generation ?? 0 }
  }
  const age = Math.max(0, now - room.clockAt)
  return { ...anchor, elapsedMs: projectClock(anchor, age) }
}

export function recordClock(room, input, now) {
  const generation = room.interventions?.generation ?? 0
  const previous = room.clock
  if (!input || input.revision <= (previous?.revision ?? 0) ||
      input.generation !== generation || input.speed !== room.snapshot.speed ||
      input.paused !== room.snapshot.paused ||
      (previous && input.elapsedMs < previous.elapsedMs)) return
  room.clock = {
    elapsedMs: input.elapsedMs, speed: input.speed, paused: input.paused,
    generation, revision: input.revision,
  }
  room.clockAt = now
  delete room.clockRequested
  delete room.controller.restoringClock
}

export function validClockRequest(action, input) {
  return (input.clock === undefined || (action === 'publish' && validClock(input.clock))) &&
    (input.clockRevision === undefined || (action === 'follow' && Number.isSafeInteger(input.clockRevision) && input.clockRevision >= 0))
}
