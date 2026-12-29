// Limit sharing is opt-in in MV Simulation. The Classroom/Teaching
// snapshot must not override local settings even if an old flag is set.
export function sharesAlarmLimits(mode: string, requested: boolean | null | undefined) {
  return mode === 'simulation' && Boolean(requested)
}

// A candidate's individual slider permissions do not grant bulk reset.
export function alarmResetLocked(role: string, mode: string) {
  return role === 'candidate' && mode === 'simulation'
}
