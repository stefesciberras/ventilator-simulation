import { plainStandalone, readLocalCheckpoint, useLocalCheckpoint } from './useLocalCheckpoint'
import { standaloneScope } from './localRunScope'
import type { SimulationProductId } from './SimulationProductAdapter'
import { captureRamp, validRamp, type RampOrigin, type PatientRamp } from './transitionRecovery.mjs'

type Saved<T> = { target: T; ramp: RampOrigin<T>; time: number; paused?: boolean; speed?: number }
type Validator<T> = (value: unknown) => value is T
const keyFor = (scope: string) => 'loppjusim.manual-transition:' + scope

function active<T>(saved: Saved<T>, valid: Validator<T>) {
  return valid(saved.target) && validRamp(saved.ramp, valid) && Number.isFinite(saved.time) && saved.time <= Number.MAX_SAFE_INTEGER &&
    [5, 10, 30, 60].includes(saved.ramp.duration) &&
    saved.time >= saved.ramp.start && saved.time < saved.ramp.start + saved.ramp.duration
}

// Only a plain standalone run can inspect a checkpoint before the scenario
// and teaching adapters mount. Only useLocalCheckpoint consumes the record.
export function initialLocalTransition<T>(product: SimulationProductId, valid: Validator<T>) {
  if (!plainStandalone()) return
  try {
    const saved = readLocalCheckpoint<Saved<T>>(keyFor(standaloneScope(product)))
    if (saved && active(saved, valid)) return saved
  } catch { /* Optional storage */ }
}

// Manual changes outside a scenario have no scenario checkpoint. Keep one
// tab-local record per product/learner, never a shared preference or history.
export function useLocalTransition<T>(scope: string | null, read: () => { ramp: PatientRamp<T> | null; time: number; paused?: boolean; speed?: number },
  valid: Validator<T>, restore: (saved: Saved<T>) => void) {
  useLocalCheckpoint<Saved<T>>(scope && keyFor(scope), () => {
    const { ramp, time, paused, speed } = read()
    if (!ramp || time >= ramp.start + ramp.duration) return null
    // A long MV ramp can start before the rebuilt sample window. Rebase
    // both timestamps together so a second reload retains the same progress.
    const origin = Math.min(0, ramp.start)
    return { target: ramp.to, ramp: captureRamp(ramp, origin)!, time: time - origin, paused, speed }
  }, saved => {
    if (active(saved, valid)) restore(saved)
  })
}
