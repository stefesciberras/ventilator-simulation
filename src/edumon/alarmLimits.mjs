import catalogue from './alarmLimitPairs.json' with { type: 'json' }

// Pure data shared by the monitor and the worker. A catalogue key is the
// stable prefix of the saved and transmitted Low/High fields.
export function createAlarmLimitSet(pairs) {
  const defaults = {}
  const definitions = Object.entries(pairs).map(([name, { defaultLow, defaultHigh, ...slider }]) => {
    const lowKey = name + 'Low'
    const highKey = name + 'High'
    defaults[lowKey] = defaultLow
    defaults[highKey] = defaultHigh
    return { ...slider, lowKey, highKey }
  })

  function valid(values) {
    return Boolean(values && typeof values === 'object' && !Array.isArray(values) &&
      Object.keys(values).length === definitions.length * 2 &&
      definitions.every(({ lowKey, highKey, min, max, step }) => {
        const low = values[lowKey]
        const high = values[highKey]
        return Object.hasOwn(values, lowKey) && Object.hasOwn(values, highKey) &&
          Number.isInteger(low) && Number.isInteger(high) && min <= low && low <= high && high <= max &&
          (low - min) % step === 0 && (high - min) % step === 0
      }))
  }

  // Saved profiles may predate a new pair. Keep the existing per-field
  // fallback for local preferences, but require complete sets on the wire.
  function restore(saved) {
    const result = { ...defaults }
    for (const key of Object.keys(defaults)) {
      if (Number.isFinite(saved?.[key])) result[key] = saved[key]
    }
    return result
  }

  function same(a, b) {
    return definitions.every(({ lowKey, highKey }) => a[lowKey] === b[lowKey] && a[highKey] === b[highKey])
  }

  function merge(base, instructor, candidate) {
    const values = { ...instructor }
    for (const { lowKey, highKey } of definitions) {
      if (instructor[lowKey] === base[lowKey] && instructor[highKey] === base[highKey]) {
        values[lowKey] = candidate[lowKey]
        values[highKey] = candidate[highKey]
      }
    }
    return values
  }

  return { definitions, defaults, restore, valid, same, merge }
}

export const edumonAlarmLimits = createAlarmLimitSet(catalogue)
