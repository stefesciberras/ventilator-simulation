import type { MonitorProfile } from '../configuration/displayPin.mjs'
import { ANAESTH_SCENARIO_MONITORING_CONTROLS } from './scenarioMonitoring'
import { setInstructorMonitorDisplay } from './monitorDisplayActions'
import type { MonitorDisplayActionId } from '../core/monitorDisplayCapabilities'
import { deactivateAction, isActionToggleRunning } from '../edusim/actions/ActionRuntime'

// Use the existing local visibility channel, not the replicated clinical action
// log. Do not mask an explicit scenario state with an organisation choice.
export function setMonitorProfile(profile: MonitorProfile, restricted: readonly MonitorDisplayActionId[] = []) {
  for (const control of ANAESTH_SCENARIO_MONITORING_CONTROLS) {
    if (restricted.includes(control.actionId)) continue
    if (isActionToggleRunning(control.actionId)) deactivateAction(control.actionId)
    setInstructorMonitorDisplay(control.actionId, profile[control.key])
  }
}
