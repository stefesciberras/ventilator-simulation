// One instructor timeline per session, in milliseconds. Wall times are never
// compared between browsers. Only the transport may supply a measured age.
export const CLOCK_REFRESH_MS = 30_000

export function validClock(value) {
  return !!value && Number.isSafeInteger(value.revision) && value.revision > 0 &&
    Number.isSafeInteger(value.generation) && value.generation >= 0 &&
    Number.isFinite(value.elapsedMs) && value.elapsedMs >= 0 && value.elapsedMs <= Number.MAX_SAFE_INTEGER &&
    typeof value.paused === 'boolean' && [0.5, 1, 1.5, 2, 4].includes(value.speed)
}

// Used by publishers on their existing exchange, not as a network timer.
export function clockDue(previous, state, ageMs) {
  return !previous || previous.generation !== state.generation ||
    previous.paused !== state.paused || previous.speed !== state.speed ||
    (!state.paused && ageMs >= CLOCK_REFRESH_MS)
}

export function projectClock(anchor, ageMs) {
  return anchor.elapsedMs + (anchor.paused ? 0 : Math.max(0, ageMs) * anchor.speed)
}

// Keep the learner's own case time in Teaching (Classroom). Only Simulation
// follows an absolute patient timeline. A paused or disconnected client never
// invents time from a missing instructor. Never rewind an active model.
export function createSessionClock(now = () => performance.now()) {
  let anchor, received, held
  return {
    get anchor() { return anchor },
    receive(next, ageMs = 0) {
      if (!validClock(next) || !Number.isFinite(ageMs) ||
          (anchor && (next.generation < anchor.generation || next.revision <= anchor.revision))) return false
      anchor = next
      received = now() - Math.max(0, ageMs)
      held = undefined
      return true
    },
    suspend() {
      if (anchor && held === undefined) held = projectClock(anchor, now() - received)
    },
    lessonTime() {
      return anchor && (held ?? projectClock(anchor, now() - received))
    },
    // The caller supplies its normal tick budget, not a render interval from
    // another device. Limit recovery work per frame and preserve fixed steps.
    advance(mode, currentMs, tickMs, paused, speed, maxExtraMs) {
      const normal = paused ? 0 : tickMs * speed
      if (!anchor) return normal
      if (held !== undefined || (paused && !anchor.paused)) return 0
      if (mode !== 'simulation') return normal
      const gap = projectClock(anchor, now() - received) - currentMs
      if (gap <= 0) return 0
      const drift = gap - normal
      // Ignore sub-frame jitter. Correct larger discrepancies gradually, even
      // when the instructor is now paused but the learner missed earlier time.
      if (Math.abs(drift) <= 20 && !paused) return normal
      return Math.max(0, Math.min(gap, normal + maxExtraMs))
    },
  }
}
