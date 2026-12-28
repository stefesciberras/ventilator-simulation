import { createContext, useContext, useLayoutEffect, useRef } from 'react'

// Null means this monitor is outside V3. The context stays local to the
// workspace, including the BIS and capnography portals, not the room.
export const LinkedWaveformFreeze = createContext<boolean | null>(null)

// Keep the last committed frame, not the live model or its rolling history.
// Unfreezing immediately displays the latest samples, even if paused.
export function useWaveformFrame<T>(live: T): T {
  const frozen = useContext(LinkedWaveformFreeze)
  const lastLive = useRef(live)
  useLayoutEffect(() => {
    if (!frozen) lastLive.current = live
  }, [frozen, live])
  return frozen ? lastLive.current : live
}
