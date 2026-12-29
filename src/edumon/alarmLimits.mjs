import config from '../alarms/alarmConfig.json' with { type: 'json' }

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

  function validPair(values, { lowKey, highKey, min, max, step }) {
    const low = values[lowKey]
    const high = values[highKey]
    // Compare integer ticks rather than taking a floating-point remainder.
    // The round trip rejects off-grid values instead of silently rounding them.
    const scale = 10 ** (String(step).split('.')[1]?.length ?? 0)
    const stride = Math.round(step * scale)
    const origin = Math.round(min * scale)
    const onGrid = value => {
      if (!Number.isFinite(value)) return false
      const ticks = Math.round(value * scale)
      return Number.isSafeInteger(ticks) && ticks / scale === value && (ticks - origin) % stride === 0
    }
    return Object.hasOwn(values, lowKey) && Object.hasOwn(values, highKey) &&
      onGrid(low) && onGrid(high) && min <= low && low <= high && high <= max
  }

  function valid(values) {
    return Boolean(values && typeof values === 'object' && !Array.isArray(values) &&
      Object.keys(values).length === definitions.length * 2 &&
      definitions.every(pair => validPair(values, pair)))
  }

  // Saved profiles may predate a new pair. Keep the existing per-field
  // fallback for local preferences, but require complete sets on the wire.
  function restore(saved) {
    const result = { ...defaults }
    for (const pair of definitions) {
      const { lowKey, highKey } = pair
      const low = saved?.[lowKey] ?? defaults[lowKey]
      const high = saved?.[highKey] ?? defaults[highKey]
      if (validPair({ [lowKey]: low, [highKey]: high }, pair)) {
        result[lowKey] = low
        result[highKey] = high
      }
    }
    return result
  }

  function same(a, b) {
    return definitions.every(({ lowKey, highKey }) => a[lowKey] === b[lowKey] && a[highKey] === b[highKey])
  }

  function merge(base, instructor, candidate, accepted) {
    const values = { ...instructor }
    for (const { lowKey, highKey } of definitions) {
      const unchanged = instructor[lowKey] === base[lowKey] && instructor[highKey] === base[highKey]
      const confirmed = accepted && instructor[lowKey] === accepted[lowKey] && instructor[highKey] === accepted[highKey]
      if (unchanged || confirmed) {
        values[lowKey] = candidate[lowKey]
        values[highKey] = candidate[highKey]
      }
    }
    return values
  }

  return { definitions, defaults, restore, valid, same, merge }
}

// Product selection is stable for the whole session. Local display choices
// must never change the wire schema or discard hidden preferences.
const select = predicate => Object.fromEntries(Object.entries(config.monitorLimits).filter(([, pair]) => predicate(pair)))
export const edumonAlarmLimits = createAlarmLimitSet(select(pair => pair.platforms.includes('anaesth')))
export const legacyAlarmLimits = createAlarmLimitSet(select(pair => pair.legacy))

// A poll can carry several completed gestures on the same handle. Follow the
// chain back from the accepted endpoint, excluding superseded proposals.
export function matchingAdjustments(completed, values) {
  const endpoints = { ...values }
  const matches = []
  for (let i = completed.length - 1; i >= 0; i--) {
    const edit = completed[i]
    if (edit.to !== endpoints[edit.key]) continue
    matches.push(edit)
    endpoints[edit.key] = edit.from
  }
  return matches.reverse()
}
