import { settingValue, type AnaesthSnapshot, type SimulationSetting } from '../session-management/anaesthSnapshot.mjs'
import { diffSessionState, filterSessionStateChanges, getLocalSessionLogRun, recordSessionLogEvent, settingChangesLabel, withSessionLogActor } from '../teaching/session/sessionLog'

function logState({ patient, paused, speed, transition }: AnaesthSnapshot) {
  return { patient, simulationPaused: paused, simulationSpeed: speed, patientTransitionSeconds: transition }
}

// Use acknowledged snapshots, never a proposal, a display preview or hydration.
// A candidate control can change several underlying ventilator fields together.
export function logPublishedSettings(run: string, previous: AnaesthSnapshot, published: AnaesthSnapshot,
  candidate?: { change: SimulationSetting; applied: AnaesthSnapshot }) {
  if (getLocalSessionLogRun('anaesth') !== run) return
  const before = logState(previous)
  const after = logState(published)
  const changes = filterSessionStateChanges(before, after, diffSessionState(before, after))
  if (candidate) {
    const { setting, value } = candidate.change
    if (settingValue(published, setting) === value) {
      if (setting === 'fiSevo') {
        withSessionLogActor('candidate', () => {
          void recordSessionLogEvent({
            category: 'device', eventType: 'anaesthesia.sevo.set',
            label: `Sevo set at ${value.toFixed(1)}%`, details: { fiSevoPercent: value },
          }).catch(() => undefined)
        })
      } else {
        const applied = logState(candidate.applied)
        const proposed = diffSessionState(before, applied)
        const accepted = changes.filter(c => proposed.some(p => p.path === c.path && Object.is(p.to, c.to)))
        if (accepted.length) {
          logChanges('candidate', before, applied, accepted)
          for (const change of accepted) changes.splice(changes.indexOf(change), 1)
        }
      }
    }
  }
  if (changes.length) logChanges('instructor', before, after, changes)
}

function logChanges(actor: 'instructor' | 'candidate', before: ReturnType<typeof logState>,
  after: ReturnType<typeof logState>, changes: ReturnType<typeof diffSessionState>) {
  withSessionLogActor(actor, () => {
    void recordSessionLogEvent({
      category: 'settings', eventType: 'simulation.settings.changed',
      label: settingChangesLabel('Settings changed', changes), details: { before, after, changes },
    }).catch(() => undefined)
  })
}
