import { isLiveInstructorSessionMode, type LiveRuntimeMode } from '../../core/runtimeModes'

export type ProductSessionRuntimeMode = LiveRuntimeMode
export const PRODUCT_SESSION_RUNTIME_MODE_KEY = 'loppjusim.product-session-runtime-mode'
export const PRODUCT_SESSION_RUNTIME_MODE_EVENT = 'loppjusim-product-runtime-mode-change'

// Only an explicit live mode on a session row selects shared Simulation.
// The panel may fall back to a preference for a row without product state.
export function productRuntimeMode(state: unknown, fallback: LiveRuntimeMode = 'teaching'): LiveRuntimeMode {
  const mode = state && typeof state === 'object' && 'runtimeMode' in state ? state.runtimeMode : undefined
  return isLiveInstructorSessionMode(mode) ? mode : fallback
}

export function readPreferredRuntimeMode(): LiveRuntimeMode {
  if (typeof window === 'undefined') return 'teaching'
  return window.localStorage.getItem(PRODUCT_SESSION_RUNTIME_MODE_KEY) === 'simulation' ? 'simulation' : 'teaching'
}

export function savePreferredRuntimeMode(mode: LiveRuntimeMode) {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(PRODUCT_SESSION_RUNTIME_MODE_KEY, mode)
  window.dispatchEvent(new Event(PRODUCT_SESSION_RUNTIME_MODE_EVENT))
}
