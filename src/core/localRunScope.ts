import type { SimulationProductId } from './SimulationProductAdapter'
import type { LoppjuSimRuntimeMode, LoppjuSimSessionRole } from './runtimeModes'

export function standaloneScope(product: SimulationProductId) {
  return product + ':standalone'
}

// Use the mounted session, not the preferred launch mode or an invite URL.
// Linked Simulation and the V2 pilot have their own authority. A local case
// can own stage checkpoints but cannot consume an unrelated manual ramp.
export function localRunScope(product: SimulationProductId, session: {
  role: LoppjuSimSessionRole
  runtimeMode: LoppjuSimRuntimeMode
  session: { id: string } | null
}, params: URLSearchParams, activeScenario: boolean, externalAuthority = false) {
  const { role, runtimeMode, session: room } = session
  const owner = externalAuthority ? null : role === 'standalone' ? standaloneScope(product)
    : runtimeMode === 'teaching' && room ? product + ':' + room.id + ':' + role : null
  const manual = activeScenario || params.has('assignment') || params.has('scenario') ? null : owner
  return { owner, manual }
}

// Keep the existing pathname key for local cases. Assignment records use
// sessionStorage instead and add their own suffix in the scenario runtime.
export function scenarioStorageKey(pathname: string) {
  return 'loppjusim.scenario-runtime:' + pathname
}
