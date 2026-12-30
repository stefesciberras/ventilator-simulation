import catalogue from '../alarms/alarmConfig.json' with { type: 'json' }
import { edumonAlarmLimits } from '../edumon/alarmLimits.mjs'

// Shared by the browser and the V3 room. A candidate can receive the pin,
// not supply it. Do not accept extra fields or change reserved BIS ranks.
export function validMonitorPin(product, pin) {
  if (!pin || typeof pin !== 'object' || Object.keys(pin).length !== 5 ||
    pin.product !== product || pin.schemaVersion !== 1 || !Number.isSafeInteger(pin.revision) ||
    pin.revision < 0 || !edumonAlarmLimits.valid(pin.limits) || !pin.priorities ||
    typeof pin.priorities !== 'object' || Object.keys(pin.priorities).length !== Object.keys(catalogue.monitor).length)
    return false
  if (pin.revision === 0 && !edumonAlarmLimits.same(pin.limits, edumonAlarmLimits.defaults)) return false
  return Object.entries(catalogue.monitor).every(([key, definition]) => {
    const rank = pin.priorities[key]
    return Object.hasOwn(pin.priorities, key) && Number.isInteger(rank) && rank >= 1 && rank <= 10 &&
      ((pin.revision > 0 && key !== 'bisLow' && key !== 'bisHigh') || rank === definition.bannerPriority)
  })
}
