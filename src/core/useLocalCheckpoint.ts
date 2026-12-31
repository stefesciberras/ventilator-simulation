import { useEffect, useRef } from 'react'
import { LOPPJUSIM_SIMULATION_RESET_EVENT } from './platformEvents'
import { scenarioStorageKey } from './localRunScope'

export function plainStandalone() {
  const params = new URLSearchParams(location.search)
  if (params.has('assignment') || params.has('scenario') || params.has('simulation') || params.has('session')) return false
  try { return !localStorage.getItem(scenarioStorageKey(location.pathname)) }
  catch { return false }
}

// A first render may inspect a checkpoint without consuming it. Only the
// mounted owner clears it and registers pagehide/reset listeners.
export function readLocalCheckpoint<T extends object>(key: string): T | null {
  const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as (T & { savedAt: number }) | null
  const age = Date.now() - (saved?.savedAt ?? 0)
  return saved && Number.isFinite(saved.savedAt) && age >= 0 && age < 5 * 60_000 ? saved : null
}

/** One short-lived, single-use checkpoint per tab and product/run. Wall time
 * limits eligibility only; the payload always uses the simulator's clock. */
export function useLocalCheckpoint<T extends object>(key: string | null, read: () => T | null,
  restore: (saved: T) => void) {
  const latest = useRef({ read, restore })
  latest.current = { read, restore }
  useEffect(() => {
    if (!key) return
    const clear = () => {
      try { sessionStorage.removeItem(key) } catch { /* optional storage */ }
    }
    try {
      const saved = readLocalCheckpoint<T>(key)
      clear()
      if (saved) latest.current.restore(saved)
    } catch { clear() }
    const save = () => {
      try {
        const payload = latest.current.read()
        if (!payload) return clear()
        sessionStorage.setItem(key, JSON.stringify({ ...payload, savedAt: Date.now() }))
      } catch { clear() }
    }
    window.addEventListener('pagehide', save)
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, clear)
    return () => {
      window.removeEventListener('pagehide', save)
      window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, clear)
    }
  }, [key])
}
