// The room arbitrates the one cuff. Only the authenticated writer can supply
// a sample; neither a follower nor a retry can start a second inflation.
const intervals = { '2m': 120000, '3m': 180000, '5m': 300000 }
const duration = 8000

export function validNibp(input, instructor) {
  if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
      !Object.keys(input).every(k => ['revision', 'command', 'sample'].includes(k))) return false
  if (input.command !== undefined && !['stat', 'off', '2m', '3m', '5m'].includes(input.command)) return false
  if (input.sample === undefined) return true
  const s = input.sample
  return instructor && input.command !== 'off' && s && Object.keys(s).length === 3 &&
    Number.isInteger(s.systolic) && s.systolic > 0 && s.systolic <= 400 &&
    Number.isInteger(s.diastolic) && s.diastolic >= 0 && s.diastolic <= s.systolic &&
    s.mean === Math.round(s.diastolic + (s.systolic - s.diastolic) / 3)
}

export function exchangeNibp(room, input, now) {
  // A simulation reset, not a page attachment, invalidates the old cuff.
  const generation = room.interventions?.generation ?? 0
  if (room.nibp && room.nibp.generation !== generation) {
    room.nibp = { generation, revision: room.nibp.revision + 1, interval: 'off', cycle: 0 }
  }
  if (!input) return
  const state = room.nibp ??= { generation, revision: 0, interval: 'off', cycle: 0 }
  // Integrate the previous instructor speed up to this exchange. Keep the
  // physical cuff on wall time, even while the automatic schedule is paused.
  const rate = room.snapshot?.paused ? 0 : room.snapshot?.speed ?? 1
  const previous = state.clock ?? { time: now, wall: now, rate }
  const cycleTime = previous.time + Math.max(0, now - previous.wall) * previous.rate
  state.clock = { wall: now, time: cycleTime, rate }
  const fresh = input.revision === state.revision
  if (state.active && now >= state.active.startedAt + duration) {
    const measuredAt = state.active.startedAt + duration
    state.reading = { ...state.active.sample, measuredAt, cycle: state.cycle, interval: state.interval }
    delete state.active
    // An extra reading retains its deadline. For a scheduled reading,
    // account for the part of this poll interval after the cuff finished.
    if (state.interval !== 'off' && state.nextAt === undefined) {
      state.nextAt = cycleTime - (now - measuredAt) * previous.rate + intervals[state.interval]
    }
    state.revision++
  }
  if (fresh && input.command) {
    if (input.command !== 'stat') {
      state.interval = input.command
      delete state.nextAt
      state.requested = !state.active && input.command !== 'off'
      state.revision++
    } else if (!state.active && !state.requested) {
      state.requested = true
      state.revision++
    }
  }
  // If a deadline falls inside a manual reading, wait for the cuff to
  // finish, then request the due cycle once.
  if (!state.active && state.nextAt !== undefined && cycleTime >= state.nextAt) {
    state.requested = true
    delete state.nextAt
    state.revision++
  }
  if (fresh && state.requested && input.sample) {
    state.active = { startedAt: now, sample: input.sample }
    state.cycle++
    state.revision++
    state.requested = false
  }
  // Withhold the result until the cuff has completed. Both screens animate
  // from the same start time, not from their individual request times.
  const active = state.active && {
    startedAt: state.active.startedAt,
    peak: Math.min(220, Math.max(160, state.active.sample.systolic + 45)),
  }
  return { now, cycleTime, rate, generation, revision: state.revision, cycle: state.cycle, interval: state.interval,
    requested: state.requested, nextAt: state.nextAt, reading: state.reading, active }
}
