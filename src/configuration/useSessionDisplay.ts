import { useEffect, useRef, useState } from 'react'
import { useLocalCheckpoint } from '../core/useLocalCheckpoint'
import { LOPPJUSIM_SIMULATION_RESET_EVENT } from '../core/platformEvents'
import type { SimulationProductId as Product } from '../core/SimulationProductAdapter'
import { displayFor, validDisplayPin, type DisplayPin, type DisplayProfile, type DisplayRole } from './displayPin.mjs'
import { organisationDisplay } from './organisationConfiguration'

type Session<P extends Product, T extends object> = {
  product: P
  // Null while recovering an identity, or when another transport owns the screen.
  scope: string | null
  role: DisplayRole
  standalone: boolean
  published?: unknown
  read: () => T
  restore: (selection: T) => void
  valid: (selection: unknown) => selection is T
  apply: (profile: DisplayProfile<P>, reset: boolean) => void
  leave: () => void
}
type Checkpoint<P extends Product, T> = { key: string; pin?: DisplayPin<P>; selection: T }

function equalProfiles(a: DisplayPin, b: DisplayPin) {
  return (['instructor', 'candidate'] as const).every(role =>
    Object.entries(a.profiles[role]).every(([key, value]) => Reflect.get(b.profiles[role], key) === value))
}

// No network lookup for a joined room, a learner or an assignment. A missing
// pin is a deliberate legacy decision, not a reason to fetch a newer revision.
export function useSessionDisplay<P extends Product, T extends object>(options: Session<P, T>) {
  const { product, scope, role, standalone } = options
  const key = scope && JSON.stringify([product, role, scope])
  const latest = useRef(options)
  latest.current = options
  const current = useRef<{ key: string; pin?: DisplayPin<P> } | null>(null)
  const recovered = useRef<Checkpoint<P, T> | null>(null)
  const [active, setActive] = useState<{ key: string; pin?: DisplayPin<P> } | null>(null)
  useLocalCheckpoint<Checkpoint<P, T>>('loppjusim.display-session:' + product, () => {
    const run = current.current
    return run?.pin ? { ...run, selection: latest.current.read() } : null
  }, saved => {
    const navigation = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
    if (navigation && navigation.type !== 'reload') return
    if (typeof saved.key === 'string' && validDisplayPin(product, saved.pin) && latest.current.valid(saved.selection))
      recovered.current = saved
  })

  useEffect(() => {
    if (!key || current.current?.key === key) return
    const saved = recovered.current?.key === key ? recovered.current : null
    recovered.current = null
    const previous = current.current
    const enter = (value: unknown) => {
      const pin = validDisplayPin(product, value) ? value : undefined
      current.current = { key, pin }
      setActive(current.current)
      if (!pin) {
        if (previous?.pin) latest.current.leave()
        return
      }
      if (saved && saved.pin?.revision === pin.revision && equalProfiles(saved.pin, pin)) latest.current.restore(saved.selection)
      else latest.current.apply(displayFor(pin, role), false)
    }
    if (!standalone) return enter(latest.current.published)
    if (saved) return enter(saved.pin)
    let cancelled = false
    void organisationDisplay(product).then(value => {
      if (!cancelled) enter(value)
    })
    return () => { cancelled = true }
  }, [product, key, role, standalone])

  useEffect(() => {
    const reset = () => {
      const run = current.current
      if (run?.pin && run.key === key) latest.current.apply(displayFor(run.pin, role), true)
    }
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, reset)
    return () => window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, reset)
  }, [key, role])
  return active?.key === key ? active.pin : undefined
}
