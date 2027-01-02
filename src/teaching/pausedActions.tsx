import { createContext, useCallback, useContext, useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { LOPPJUSIM_SESSION_ENDED_EVENT, LOPPJUSIM_SIMULATION_RESET_EVENT } from '../core/platformEvents'
import './pausedActions.css'

type Action = () => void | Promise<void>
type Pending = { name: string; apply: Action }
type PauseGate = { paused: boolean; blocked: boolean; run: (name: string, apply: Action) => void }
export const PauseContext = createContext<PauseGate>({ paused: false, blocked: false, run: (_, apply) => { void apply() } })
export const usePausedActions = () => useContext(PauseContext)

const notice = 'Session paused · Controls are unavailable until the simulation resumes.'
const marker = 'loppjusim:paused-actions:'
function remember(scope: string, pending: boolean) {
  // Never persist executable commands or replay an uncertain dose after a reload.
  try {
    if (pending) sessionStorage.setItem(marker + scope, 'pending')
    else sessionStorage.removeItem(marker + scope)
  } catch { /* Storage is optional; the live queue is still scoped to this monitor. */ }
}

export function usePauseGate(paused: boolean, learner: boolean, scope: string, ready = true, canResume = false) {
  const queue = useRef<Pending[]>([])
  const draining = useRef(false)
  const current = useRef({ paused, learner, ready, scope })
  current.current = { paused, learner, ready, scope }
  const [message, setMessage] = useState('')
  const [count, setCount] = useState(0)
  const [revision, setRevision] = useState(0)
  const blocked = learner && paused

  const clear = useCallback(() => {
    queue.current = []
    remember(scope, false)
    setCount(0)
    setMessage('')
  }, [scope])

  useEffect(() => {
    queue.current = []
    setCount(0)
    setMessage('')
    try {
      if (sessionStorage.getItem(marker + scope)) {
        remember(scope, false)
        setMessage('Queued actions were cancelled on reload. Check the session log before selecting them again.')
      }
    } catch { /* No storage available. */ }
    window.addEventListener(LOPPJUSIM_SESSION_ENDED_EVENT, clear)
    window.addEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, clear)
    return () => {
      queue.current = []
      window.removeEventListener(LOPPJUSIM_SESSION_ENDED_EVENT, clear)
      window.removeEventListener(LOPPJUSIM_SIMULATION_RESET_EVENT, clear)
    }
  }, [scope, clear])

  useEffect(() => {
    if (learner) {
      if (queue.current.length) clear()
      return
    }
    if (paused || !ready || draining.current || !queue.current.length) return
    // One action per committed render. The scenario observer reads the latest
    // activation; batching two doses would hide the first trigger from it.
    draining.current = true
    const next = queue.current.shift()!
    setCount(queue.current.length)
    if (!queue.current.length) remember(scope, false)
    const release = async () => {
      try {
        await next.apply()
      } catch {
        if (current.current.scope === scope) {
          clear()
          setMessage('Queued action interrupted. Check the session log before retrying.')
        }
      } finally {
        draining.current = false
        setRevision(value => value + 1)
      }
    }
    void release()
  }, [paused, learner, ready, scope, revision, clear])

  const run = useCallback((name: string, apply: Action) => {
    const state = current.current
    if (state.scope !== scope) return
    if (state.paused && state.learner) return
    if (!state.paused && !queue.current.length && !draining.current) {
      void apply()
      return
    }
    if (queue.current.length >= 32) {
      setMessage('Action queue full. This action was not added.')
      return
    }
    queue.current.push({ name, apply })
    remember(scope, true)
    setCount(queue.current.length)
    setMessage('')
    setRevision(value => value + 1)
  }, [scope])

  const stop = (event: SyntheticEvent) => {
    if (!blocked) return
    const target = event.target as Element
    if (target.closest?.('.simulation-lobby a, .secondary-monitor-surface .teaching-media-header button')) return
    if (canResume && target.closest?.('.top-simulation-pause')) return
    event.preventDefault()
    event.stopPropagation()
  }
  const handlers = blocked ? {
    onClickCapture: stop, onPointerDownCapture: stop, onPointerUpCapture: stop, onMouseDownCapture: stop,
    onTouchStartCapture: stop, onKeyDownCapture: stop, onInputCapture: stop, onChangeCapture: stop,
    onSubmitCapture: stop, onContextMenuCapture: stop,
  } : {}
  const status = blocked ? notice : message || (count ? paused
    ? `${queue.current.at(-1)?.name} queued for Resume · ${count} pending`
    : 'Waiting for the session to reconnect before applying queued actions.' : '')
  return { gate: { paused, blocked, run }, handlers, clear, toast: status &&
    <div className="paused-action-status" role="status" aria-live="polite">{status}</div> }
}
