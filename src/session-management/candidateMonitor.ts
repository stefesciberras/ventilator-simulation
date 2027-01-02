import { setMonitorProfile } from '../edumon/displayDefaults'
import type { MonitorProfile } from '../configuration/displayPin.mjs'
import type { PressureLimits } from '../edumon/alarmSources'
import { edumonAlarmLimits } from '../edumon/alarmLimits.mjs'
import type { EdusimActionDefinition } from '../edumon/actionLibrary'
import { validBisSample, type BisReading, type BisSample } from '../edumon/bisRecovery'
import { readMonitorVisibility, restoreMonitorVisibility, validMonitorVisibility } from '../edumon/monitorVisibility'
import { EDUMON_MONITOR_DISPLAY_ACTION_IDS, setInstructorMonitorDisplay, subscribeToInstructorMonitorDisplays } from '../edumon/monitorDisplayActions'
import { ANAESTH_SCENARIO_MONITORING_CONTROLS, applyEdumonScenarioMonitoringControl } from '../edumon/scenarioMonitoring'
import type { CandidateDisplay } from './candidateDisplay'
import { subscribeToActionRuntime } from '../edusim/actions/ActionRuntime'

export { initialLinkedBis } from '../edumon/bisRecovery'

const storageKey = 'loppjusim-v3-candidate-monitor'
type CuffLimits = { cycle: number; measuredAt: number; limits: PressureLimits }
const inRange = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 100

// Only local presentation state belongs here. Never store a claim, replay a
// clinical action or reuse a reading from an earlier simulation reset.
export function candidateMonitor(room: string, generation: number, role: 'candidate' | 'instructor' = 'candidate', defaults?: { revision: number; profile: MonitorProfile }, displaySession?: string) {
  // Keep the existing candidate key and never mix the two roles in one tab.
  const key = role === 'candidate' ? storageKey : storageKey + '-instructor'
  let saved: { displaySession?: string; revision?: number; room?: string; generation?: number; enabled?: unknown; local?: unknown; bis?: BisReading; cuff?: CuffLimits; displayScope?: string; displayRevision?: number } = {}
  try {
    const data = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (data?.room === room && data.generation === generation) saved = data
  } catch { /* Storage may be blocked or malformed. */ }
  const recovered = saved.revision === defaults?.revision && saved.displaySession === displaySession && validMonitorVisibility(saved)
  let initialise = Boolean(defaults && !recovered)
  const selection = {
    enabled: Array.isArray(saved.enabled) ? saved.enabled : [],
    local: Array.isArray(saved.local) ? saved.local : undefined,
  }
  const initialBis = inRange(saved.bis?.index) && inRange(saved.bis?.displayed) ? saved.bis : undefined
  let bis: BisReading | undefined = initialBis
  let cuff = saved.cuff
  let displayScope = defaults && !recovered ? undefined : saved.displayScope
  let displayRevision = Number.isSafeInteger(saved.displayRevision) ? saved.displayRevision! : 0
  let visible: ReturnType<typeof readMonitorVisibility> = selection
  const write = () => {
    try { sessionStorage.setItem(key, JSON.stringify({ room, generation, displaySession, revision: defaults?.revision, ...visible, bis, cuff, displayScope, displayRevision })) }
    catch { /* Continue without tab recovery. */ }
  }
  return {
    configured: Boolean(defaults),
    // Apply each instruction once, not on every poll. A later local choice
    // survives refresh until a newer command targets that particular display.
    applyDisplay(display: CandidateDisplay) {
      if (role !== 'candidate' || generation !== display.generation) return
      const applied = displayScope === display.scope ? displayRevision : 0
      if (display.revision <= applied) return
      for (const control of ANAESTH_SCENARIO_MONITORING_CONTROLS) {
        const command = display.commands[control.actionId]
        if (!command || command.revision <= applied) continue
        if (defaults) setInstructorMonitorDisplay(control.actionId, false)
        if (control.actionId === EDUMON_MONITOR_DISPLAY_ACTION_IDS.capnography)
          setInstructorMonitorDisplay(control.actionId, command.enabled)
        else applyEdumonScenarioMonitoringControl(control, command.enabled)
      }
      displayScope = display.scope
      displayRevision = display.revision
      write()
    },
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
      if (initialise && defaults) {
        initialise = false
        setMonitorProfile(defaults.profile)
        visible = readMonitorVisibility()
        write()
      } else {
        restoreMonitorVisibility(visible, definitions)
      }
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
