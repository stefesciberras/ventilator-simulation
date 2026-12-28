// The V3 wire format contains only the three pairs exposed by the Anaesth
// dialog. Equal handles are valid; no alarm state or silence flags travel.
const pairs = [
  ['heartRateLow', 'heartRateHigh', 20, 250],
  ['mapLow', 'mapHigh', 20, 180],
  ['spo2Low', 'spo2High', 50, 100],
]

export function validAlarmLimits(values) {
  return values && typeof values === 'object' && !Array.isArray(values) &&
    Object.keys(values).length === 6 && pairs.every(([low, high, min, max]) =>
      Number.isInteger(values[low]) && Number.isInteger(values[high]) &&
      values[low] >= min && values[low] <= values[high] && values[high] <= max)
}

export function sameAlarmLimits(a, b) {
  return pairs.every(([low, high]) => a[low] === b[low] && a[high] === b[high])
}

// Keep each pair atomic. Simultaneous edits to other pairs can coexist.
export function mergeAlarmLimits(base, instructor, candidate) {
  const values = { ...instructor }
  for (const [low, high] of pairs) {
    if (instructor[low] === base[low] && instructor[high] === base[high]) {
      values[low] = candidate[low]
      values[high] = candidate[high]
    }
  }
  return values
}
