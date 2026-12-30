import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react'
import type { SimulationProductId } from '../core/SimulationProductAdapter'
import { useLocalCheckpoint } from '../core/useLocalCheckpoint'
import { LOPPJUSIM_SIMULATION_RESET_EVENT } from '../core/platformEvents'
import { pinAlarms, validLimits, validPin, type AlarmPin } from './alarmPin'
import { organisationAlarms } from './organisationAlarms'

type Product = SimulationProductId
type Limits<P extends Product> = AlarmPin<P>['limits']
type State<P extends Product> = { scope: string; pin: AlarmPin<P>; limits: Limits<P> }
type Transport = 'local' | 'room' | 'assignment' | 'preview'

function initial<P extends Product>(scope: string, pin: AlarmPin<P>): State<P> {
  return { scope, pin, limits: { ...pin.limits } }
}

// One tab checkpoint per product. The session/role is inside the record, not
// a reusable product preference. Linked rooms recover from the room instead.
export function useSessionAlarms<P extends Product>(product: P, transport: Transport = 'local') {
  const local = transport === 'local'
  const scenario = new URLSearchParams(location.search).get('scenario')
  const standalone = scenario ? 'scenario:' + scenario : 'standalone'
  const [state, setState] = useState(() => initial(standalone, pinAlarms(product)))
  const current = useRef(state)
  const restored = useRef<State<P> | null>(null)
  const started = useRef(false)
  const change = useCallback((next: State<P>) => {
    current.current = next
    setState(next)
  }, [])

  const enter = useCallback((scope: string, supplied: unknown, authoritative?: unknown) => {
    if (started.current && current.current.scope === scope) return current.current.limits
    const saved = restored.current
    restored.current = null
    started.current = true
    const pin = validPin(product, supplied) ? structuredClone(supplied) : pinAlarms(product)
    const next = initial(scope, pin)
    if (saved?.scope === scope && saved.pin.revision === pin.revision &&
        Object.entries(pin.limits).every(([key, n]) => saved.pin.limits[key as keyof Limits<P>] === n) &&
        Object.entries(pin.priorities).every(([key, n]) => saved.pin.priorities[key as keyof AlarmPin<P>['priorities']] === n))
      next.limits = saved.limits
    if (validLimits(product, authoritative)) next.limits = { ...authoritative }
    change(next)
    return next.limits
  }, [product, change])

  const setLimits = useCallback((update: SetStateAction<Limits<P>>) => {
    const last = current.current
    const limits = typeof update === 'function' ? update(last.limits) : update
    if (!validLimits(product, limits) || limits === last.limits) return
    started.current = true
    change({ ...last, limits })
  }, [product, change])

  const reset = useCallback(() => {
    restored.current = null
    const { scope, pin } = current.current
    change(initial(scope, pin))
  }, [change])

  const leave = useCallback(() => {
    restored.current = null
    started.current = false
    const next = initial('standalone', pinAlarms(product))
    change(next)
    if (transport === 'local' || transport === 'assignment') void organisationAlarms(product).then(pin => {
      if (!started.current && current.current === next) change(initial('standalone', pin))
    })
  }, [change, product, transport])

  useLocalCheckpoint<State<P>>(local || transport === 'assignment' ? 'loppjusim.alarm-session:' + product : null,
    () => transport === 'assignment' && !current.current.scope.startsWith('remote:') ? null : current.current, saved => {
      // A fresh navigation, even to the same URL, starts a new standalone
      // run. Some embedded browsers omit navigation timing entirely.
      const navigation = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined
      if (navigation && navigation.type !== 'reload') return
      if (!validPin(product, saved.pin) || !validLimits(product, saved.limits) || typeof saved.scope !== 'string') return
      restored.current = saved
      if (local && saved.scope === standalone) {
        started.current = true
        change({ scope: saved.scope, pin: saved.pin, limits: saved.limits })
        restored.current = null
      }
    })

  useEffect(() => {
    if (!local || started.current) return
    let cancelled = false
    void organisationAlarms(product).then(pin => {
      if (!cancelled && !started.current && pin.revision > 0) change(initial(standalone, pin))
    })
    return () => { cancelled = true }
  }, [product, local, standalone, change])

  useEffect(() => {
    const onReset = () => {
      restored.current = null
      if (local && !current.current.scope.startsWith('teaching:')) reset()
    }
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, onReset)
    return () => window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, onReset)
  }, [leave, local, reset])

  return { pin: state.pin, limits: state.limits, setLimits, reset, enter, leave }
}
