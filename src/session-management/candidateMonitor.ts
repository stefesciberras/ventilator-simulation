import type { PressureLimits } from '../edumon/alarmSources'
import { edumonAlarmLimits } from '../edumon/alarmLimits.mjs'
import type { EdusimActionDefinition } from '../edumon/actionLibrary'
import { validBisSample, type BisReading, type BisSample } from '../edumon/bisRecovery'
import { readMonitorVisibility, restoreMonitorVisibility } from '../edumon/monitorVisibility'
import { subscribeToInstructorMonitorDisplays } from '../edumon/monitorDisplayActions'
import { subscribeToActionRuntime } from '../edusim/actions/ActionRuntime'

export { initialLinkedBis } from '../edumon/bisRecovery'

const storageKey = 'loppjusim-v3-candidate-monitor'
type CuffLimits = { cycle: number; measuredAt: number; limits: PressureLimits }
const inRange = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 100

// Only local presentation state belongs here. Never store a claim, replay a
// clinical action or reuse a reading from an earlier simulation reset.
export function candidateMonitor(room: string, generation: number, role: 'candidate' | 'instructor' = 'candidate') {
  // Keep the existing candidate key and never mix the two roles in one tab.
  const key = role === 'candidate' ? storageKey : storageKey + '-instructor'
  let saved: { room?: string; generation?: number; enabled?: unknown; local?: unknown; bis?: BisReading; cuff?: CuffLimits } = {}
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (data?.room === room && data.generation === generation) saved = data
  } catch { /* Storage may be blocked or malformed. */ }
  const selection = {
    enabled: Array.isArray(saved.enabled) ? saved.enabled : [],
    local: Array.isArray(saved.local) ? saved.local : undefined,
  }
  const initialBis = inRange(saved.bis?.index) && inRange(saved.bis?.displayed) ? saved.bis : undefined
  let bis: BisReading | undefined = initialBis
  let cuff = saved.cuff
  let visible: ReturnType<typeof readMonitorVisibility> = selection
  const write = () => {
    try { sessionStorage.setItem(key, JSON.stringify({ room, generation, ...visible, bis, cuff })) }
    catch { /* Continue without tab recovery. */ }
  }
  return {
    // A reattached monitor must not compare a retained reading to newer slider values.
    // Store only its thresholds, scoped to this role, room, generation and completed cycle.
    cuffLimits(cycle: number, measuredAt: number, limits: PressureLimits): PressureLimits {
      const cached = cuff?.limits
      if (cuff?.cycle === cycle && cuff.measuredAt === measuredAt && cached &&
          edumonAlarmLimits.valid({ ...edumonAlarmLimits.defaults, ...cached }) &&
          Object.keys(limits).every(key => Object.hasOwn(cached, key))) return cached
      cuff = { cycle, measuredAt, limits }
      write()
      return limits
    },
    get initialBis() { return bis },
    saveBis(sample: BisReading | BisSample) {
      if ('time' in sample && (!validBisSample(sample) || (validBisSample(bis) && sample.time < bis.time))) return
      bis = sample
      write()
    },
    attach(definitions: EdusimActionDefinition[]) {
      restoreMonitorVisibility(visible, definitions)
      const sync = () => {
        const next = readMonitorVisibility()
        if (next.enabled.join() !== visible.enabled.join() || next.local?.join() !== visible.local?.join()) {
          visible = next
          write()
        }
      }
      sync()
      const stopActions = subscribeToActionRuntime(sync)
      const stopDisplays = subscribeToInstructorMonitorDisplays(sync)
      return () => { stopActions(); stopDisplays() }
    },
  }
}

export type CandidateMonitor = ReturnType<typeof candidateMonitor>
