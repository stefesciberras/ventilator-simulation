import { useLocalCheckpoint } from './useLocalCheckpoint'
import { captureRamp, validRamp, type RampOrigin, type PatientRamp } from './transitionRecovery.mjs'

type Saved<T> = { target: T; ramp: RampOrigin<T>; time: number }

// Manual changes outside a scenario have no scenario checkpoint. Keep one
// tab-local record per product/learner, never a shared preference or history.
export function useLocalTransition<T>(scope: string | null, read: () => { ramp: PatientRamp<T> | null; time: number },
  valid: (value: unknown) => value is T, restore: (saved: Saved<T>) => void) {
  useLocalCheckpoint<Saved<T>>(scope && 'loppjusim.manual-transition:' + scope, () => {
    const { ramp, time } = read()
    if (!ramp || time >= ramp.start + ramp.duration) return null
    return { target: ramp.to, ramp: captureRamp(ramp)!, time }
  }, saved => {
    if (valid(saved.target) && validRamp(saved.ramp, valid) && Number.isFinite(saved.time) &&
        saved.time >= saved.ramp.start && saved.time < saved.ramp.start + saved.ramp.duration) {
      restore(saved)
    }
  })
}
