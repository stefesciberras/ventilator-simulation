// A ramp travels with its target, never with a rendered measurement. Seconds
// are in the owning simulation's time domain, not Date.now() or wall time.
export function captureRamp(ramp, origin = 0) {
  if (!ramp) return undefined
  return { from: ramp.from, start: ramp.start - origin, duration: ramp.duration }
}

export function validRamp(value, validFrom) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 3 && Number.isFinite(value.start) && value.start >= 0 &&
    Number.isFinite(value.duration) && value.duration > 0 &&
    Number.isFinite(value.start + value.duration) && validFrom(value.from)
}

export function recoverRamp(saved, target, time, validFrom, origin = 0) {
  if (!validRamp(saved, validFrom) || !Number.isFinite(time) || time >= saved.start + saved.duration) return null
  return { from: saved.from, to: target, start: saved.start + origin, duration: saved.duration }
}
