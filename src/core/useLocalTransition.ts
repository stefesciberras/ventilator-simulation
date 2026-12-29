import { useEffect, useRef } from 'react'
import { LOPPJUSIM_SIMULATION_RESET_EVENT } from './platformEvents'
import { captureRamp, validRamp, type RampOrigin, type PatientRamp } from './transitionRecovery.mjs'

type Saved<T> = { target: T; ramp: RampOrigin<T>; time: number; savedAt: number }

// Manual changes outside a scenario have no scenario checkpoint. Keep one
// tab-local record per product/learner, never a shared preference or history.
export function useLocalTransition<T>(scope: string | null, read: () => { ramp: PatientRamp<T> | null; time: number },
  valid: (value: unknown) => value is T, restore: (saved: Saved<T>) => void) {
  const latest = useRef({ read, restore, valid })
  latest.current = { read, restore, valid }
  useEffect(() => {
    if (!scope) return
    const key = 'loppjusim.manual-transition:' + scope
    const clear = () => {
      try { sessionStorage.removeItem(key) } catch { /* optional storage */ }
    }
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Saved<T> | null
      clear()
      const age = Date.now() - (saved?.savedAt ?? 0)
      if (saved && age >= 0 && age < 5 * 60_000 && latest.current.valid(saved.target) &&
          validRamp(saved.ramp, latest.current.valid) && Number.isFinite(saved.time) &&
          saved.time >= saved.ramp.start && saved.time < saved.ramp.start + saved.ramp.duration) {
        latest.current.restore(saved)
      }
    } catch { clear() }
    const save = () => {
      const { ramp, time } = latest.current.read()
      if (!ramp || time >= ramp.start + ramp.duration) return clear()
      try {
        sessionStorage.setItem(key, JSON.stringify({ target: ramp.to, ramp: captureRamp(ramp), time, savedAt: Date.now() }))
      } catch { /* continue with the local model */ }
    }
    const reset = () => { clear() }
    window.addEventListener('pagehide', save)
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, reset)
    return () => {
      window.removeEventListener('pagehide', save)
      window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, reset)
    }
  }, [scope])
}
