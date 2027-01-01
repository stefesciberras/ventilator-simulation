import assert from 'node:assert/strict'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'
import { monitor } from './fixtures/anaesth-monitor.mjs'

// The room projects the instructor's clock using Date.now(). The two monitor
// fixtures only advance on explicit frames. Mounting, polling and reloading
// must not add real CPU time to the candidate's simulation.
const realNow = Date.now
let roomTime = realNow()
Date.now = () => roomTime

const room = 'a'.repeat(64)
const claim = 'c'.repeat(64)
let saved
const service = new SessionV3Room({
  storage: {
    get: async () => structuredClone(saved), put: async (_, data) => { saved = structuredClone(data) },
    setAlarm: async () => {}, delete: async () => { saved = undefined }, deleteAlarm: async () => {},
  },
  id: room, blockConcurrencyWhile: fn => fn(),
})
const call = (action, input) => service.fetch(new Request('https://room.internal/' + action, {
  method: 'POST', body: JSON.stringify(input),
}))
const { session, ticket } = await (await call('start', {})).json()
assert.equal((await call('join', { ticket, claim })).status, 200)
let lost = false
const remote = {
  room, session, manualPolls: true, async exchange(action, body, reply) {
    const response = await call(action, body)
    const result = await response.json()
    assert.equal(response.status, 200, action + ': ' + JSON.stringify(result))
    for (const key of Object.keys(reply)) delete reply[key]
    Object.assign(reply, result)
    if (lost && body.scenario) {
      lost = false
      throw new Error('Lost acknowledgement')
    }
  },
  scenario: scenario => {
    scenario.supportedModes = ['simulation']
    const [initial, next] = scenario.definition.stages
    initial.appliedVariableIds = ['heartRate', 'temperatureC', 'spo2', 'fiSevoPercent', 'monitorInvasiveBloodPressure']
    initial.snapshot.patient.anaestheticGases = { fiSevoPercent: 2 }
    initial.transitionOverrides.spo2 = { mode: 'immediate' }
    initial.transitionOverrides.fiSevoPercent = { mode: 'linear', durationSeconds: 12.5 }
    initial.snapshot.monitoring = { invasiveBloodPressure: true, bis: true }
    initial.notes = 'Private teaching notes'
    initial.triggers = []
    next.appliedVariableIds = ['heartRate', 'monitorInvasiveBloodPressure']
    next.snapshot.monitoring = { invasiveBloodPressure: false }
    next.triggers = [{ type: 'question-correct' }]
    next.content = { kind: 'question', question: { title: 'What next?', kind: 'mcq', body: 'Choose', explanation: 'Private rationale',
      correctOptionId: 'yes', options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] } }
    scenario.definition.stages.push({ ...next, id: 'final', name: 'Final', content: { kind: 'state' },
      appliedVariableIds: ['depthOfAnaesthesia'], triggers: [{ type: 'manual' }],
      snapshot: { ...next.snapshot, patient: { ...next.snapshot.patient, anaestheticPhysiology: {
        ...next.snapshot.patient.anaestheticPhysiology, depthOfAnaesthesia: 3,
      } } },
      transitionOverrides: { depthOfAnaesthesia: { mode: 'linear', durationSeconds: 7.5 } },
    })
    scenario.definition.branches = [{ id: 'drug', fromStageId: initial.id, toStageId: next.id,
      trigger: { type: 'clinical-action', actor: 'candidate', actionId: 'propofol' } }]
  },
}
const launch = m => m.act(async () => m.page.dispatchEvent(new m.page.CustomEvent('loppjusim:run-scenario', {
  detail: { definition: m.page.scenarioDefinition, simulationTime: m.page.testElapsed },
})))
const panel = m => m.page.document.querySelector('.shared-scenario-runtime-panel')
const assertCandidateHasNoControls = () => {
  assert.equal(candidate.page.document.querySelector('.shared-scenario-runtime-modal, .shared-scenario-runtime-panel, [aria-label="Active scenario stage"]'), null)
}
const checkSessionButtons = async (m, expected) => {
  await m.act(async () => m.page.dispatchEvent(new m.page.Event('loppjusim:open-sessions')))
  const sessions = [...m.page.document.querySelectorAll('.secondary-monitor-surface .simulation-lobby')]
  assert.ok(sessions.length)
  for (const session of sessions) {
    assert.deepEqual([...session.querySelectorAll('button')].map(button => button.textContent), expected)
  }
  return sessions[0].querySelector('button')
}
const closeSessions = m => m.act(async () => {
  for (const dialog of m.page.document.querySelectorAll('.secondary-monitor-surface')) {
    if (dialog.querySelector('.simulation-lobby')) dialog.querySelector('button').click()
  }
})
let host = await monitor('instructor', remote)
let candidate = await monitor('candidate', remote)
const poll = async (count = 1) => {
  for (let n = 0; n < count; n++) { await host.poll(); await candidate.poll() }
}
const advanceBoth = async ticks => {
  await host.advance(ticks)
  await candidate.advance(ticks)
  roomTime += ticks * 100
}
await poll(4)
await launch(candidate)
assert.equal(panel(candidate), null)
await launch(host)
await host.wait(10)
assert.ok(panel(host), host.page.document.body.textContent.slice(0, 550))
lost = true
await poll(3)
assert.equal(saved.scenario?.visit, 1)
assert.equal(saved.candidateDisplay.revision, 1)
assert.equal(host.displays()[1], false)
assert.equal(candidate.displays()[1], true)
assert.equal(candidate.displays()[0], false)
assertCandidateHasNoControls()
assert.equal(candidate.page.document.querySelector('.shared-scenario-question-modal'), null)
await checkSessionButtons(candidate, [])
await closeSessions(candidate)
await checkSessionButtons(host, ['Show scenario', 'End scenario'])
await closeSessions(host)
// The launcher uses the current simulation clock, which already includes
// the initial trace window. No parameter should jump to its final target.
const plan = saved.snapshot.scenarioRamp
assert.equal(plan.start, host.page.testElapsed)
assert.deepEqual(plan.tracks, [
  { path: 'heartRate', from: 78, duration: 5 },
  { path: 'temperatureC', from: 37, duration: 3 },
  { path: 'anaestheticGases.fiSevoPercent', from: 0, duration: 12.5 },
])
const check = (heartRate, temperatureC, fiSevo) => {
  for (const [role, { page }] of [['instructor', host], ['candidate', candidate]]) {
    const patient = page.testEffective
    const sample = `${role} at ${page.testElapsed}s (stage start ${plan.start}s)`
    assert.equal(patient.spo2, 92)
    assert.ok(Math.abs(patient.heartRate - heartRate) < 0.001, `${sample}: heartRate ${patient.heartRate}, expected ${heartRate}`)
    assert.ok(Math.abs(patient.temperatureC - temperatureC) < 0.001, `${sample}: temperatureC ${patient.temperatureC}, expected ${temperatureC}`)
    assert.ok(Math.abs(patient.anaestheticGases.fiSevoPercent - fiSevo) < 0.001, `${sample}: fiSevo ${patient.anaestheticGases.fiSevoPercent}, expected ${fiSevo}`)
  }
}
check(78, 37, 0)
await advanceBoth(15)
await poll(3)
check(90.6, 36.4, 0.24)
const refreshCandidate = await candidate.close()
candidate = await monitor('candidate', remote, refreshCandidate)
await poll(3)
check(90.6, 36.4, 0.24)
const refreshInstructor = await host.close()
host = await monitor('instructor', remote, refreshInstructor)
await poll(4)
check(90.6, 36.4, 0.24)
assert.deepEqual(saved.snapshot.scenarioRamp, plan)
assert.equal(saved.scenario.visit, 1)
assert.equal(saved.candidateDisplay.revision, 1)
remote.disconnected = true
await candidate.poll()
await candidate.advance(5)
check(90.6, 36.4, 0.24)
remote.disconnected = false
await poll(4)
await advanceBoth(22)
await poll(3)
check(109.08, 35.8, 0.592)
assert.deepEqual(saved.snapshot.scenarioRamp, plan)
// A candidate gesture goes through the normal permission and acceptance path.
await candidate.click('button[aria-label^="Adjust inspired sevoflurane"]')
await candidate.setField(candidate.page.document.querySelector('.edumon-gas-slider-overlay input'), 1.6)
await candidate.wait(10)
await poll(4)
check(109.08, 35.8, 1.6)
assert.equal(saved.snapshot.scenarioRamp.start, plan.start)
assert.deepEqual(saved.snapshot.scenarioRamp.tracks, plan.tracks.slice(0, 2))
await advanceBoth(15)
await poll(3)
check(120, 35.8, 1.6)
assert.equal(saved.snapshot.scenarioRamp, undefined)
// Open Actions before pausing, without administering a dose.
await candidate.act(async () => [...candidate.page.document.querySelectorAll('button')].find(el => el.textContent.trim() === 'ACTIONS')?.click())
await candidate.wait(20)
const collapsed = candidate.page.document.querySelector('[data-action-section="drugs"] button[aria-expanded="false"]')
if (collapsed) await candidate.act(async () => collapsed.click())
await host.pause()
await poll(5)
assert.equal(saved.snapshot.paused, true)
assert.equal(candidate.paused(), true)
assert.match(candidate.page.document.querySelector('.paused-action-status').textContent, /Session paused/)
// A late or retried request must not bypass the paused UI or replay on resume.
const journal = saved.interventions
const pausedCommand = {
  v: 2, catalogue: journal.catalogue, after: 0,
  scope: { session: journal.session, epoch: journal.epoch, generation: journal.generation, device: saved.candidate.interventions.device },
  submit: { kind: 'clinical', id: crypto.randomUUID(), base: saved.sequence, op: 'pulse', action: 'propofol', intensity: 1, instance: null, version: 0 },
}
const attemptPausedAction = async () => {
  const interventions = { ...pausedCommand, after: saved.candidate.interventions.acknowledged }
  const result = await (await call('follow', { claim, sequence: saved.sequence, interventions })).json()
  assert.equal(result.interventions.submission.rejection, 'session-paused')
}
await attemptPausedAction()
await host.drug('Atropine')
assert.match(host.page.document.querySelector('.paused-action-status').textContent, /Atropine queued for Resume/)
await candidate.drug('Propofol')
const collapseDrugs = candidate.page.document.querySelector('[data-action-section="drugs"] button[aria-expanded="true"]')
assert.ok(collapseDrugs)
await candidate.act(async () => collapseDrugs.click())
assert.equal(collapseDrugs.getAttribute('aria-expanded'), 'true')
await poll(5)
assert.equal(saved.scenario.visit, 1)
assert.equal(saved.interventions.records.filter(r => r.sequence).length, 0)
assert.equal(host.diagnostics().history.filter(r => r.actionId === 'atropine').length, 0)
assert.equal(candidate.diagnostics().history.filter(r => r.actionId === 'propofol').length, 0)
await host.pause()
await poll(6)
assert.equal(saved.snapshot.paused, false)
await attemptPausedAction()
assert.equal(candidate.page.document.querySelector('.paused-action-status'), null)
assert.deepEqual(saved.interventions.records.filter(r => r.sequence).map(r => r.action), ['atropine'])
// The instructor's intervention is not a candidate trigger.
assert.equal(saved.scenario.visit, 1)
await candidate.drug('Propofol')
await poll(6)
assert.equal(saved.scenario.visit, 2)
assert.equal(saved.snapshot.scenarioRamp, undefined)
assert.equal(saved.candidateDisplay.revision, 2)
assert.equal(candidate.displays()[1], false)
assert.equal(saved.interventions.records.filter(r => r.sequence && r.action === 'propofol').length, 1)
assert.equal(panel(host).querySelector('input'), null)
assert.match(panel(host).textContent, /Awaiting candidate answer/)
assert.equal(host.page.document.querySelector('.shared-scenario-question-modal'), null)
assert.equal(candidate.page.document.querySelectorAll('.shared-scenario-question-modal').length, 1)
assert.doesNotMatch(candidate.page.document.querySelector('.shared-scenario-question-modal').textContent, /Private/)
assertCandidateHasNoControls()
await candidate.click('[aria-label="Hide question"]')
assert.equal(candidate.page.document.querySelector('.shared-scenario-question-modal'), null)
const showQuestion = await checkSessionButtons(candidate, ['Show question'])
await candidate.act(async () => showQuestion.click())
assert.equal(candidate.page.document.querySelector('.secondary-monitor-surface .simulation-lobby'), null)
assert.equal(candidate.page.document.querySelectorAll('.shared-scenario-question-modal').length, 1)
assertCandidateHasNoControls()
const stageLog = () => host.entries().filter(r => r.event_type === 'scenario.stage_committed')
const runId = saved.scenario.runId
const response = { scope: saved.scenario.scope, generation: 0, runId, visit: 2, optionId: 'yes' }
await host.pause()
await poll(4)
assert.equal(candidate.page.document.querySelector('.shared-scenario-question-modal'), null)
assert.equal((await call('follow', { claim, scenario: response })).status, 200)
assert.equal(saved.scenario.answer, undefined)
await host.pause()
await poll(4)
assert.equal(candidate.page.document.querySelectorAll('.shared-scenario-question-modal').length, 1)
assert.equal(saved.scenario.answer, undefined)
assert.equal((await call('follow', { claim, scenario: { ...response, optionId: 'bad' } })).status, 200)
assert.equal(saved.scenario.answer, undefined)
assert.equal((await call('follow', { claim, scenario: { ...response, role: 'instructor' } })).status, 400)
assert.equal((await call('follow', { claim, scenario: { ...response, visit: 1 } })).status, 200)
assert.equal(saved.scenario.answer, undefined)
assert.equal((await call('publish', { session, writer: 'f'.repeat(64), sequence: saved.sequence, scenario: {
  ...response, optionId: undefined, view: null, revision: 3,
} })).status, 410)
const beforeRefresh = await candidate.close()
candidate = await monitor('candidate', remote, beforeRefresh)
await poll(3)
assert.equal(saved.scenario.visit, 2)
assert.equal(saved.candidateDisplay.revision, 2)
const instructorStorage = await host.close()
host = await monitor('instructor', remote, instructorStorage)
await poll(4)
assert.equal(saved.scenario.runId, runId)
assert.equal(saved.scenario.visit, 2)
assert.equal(stageLog().length, 2)
assert.equal(saved.candidateDisplay.revision, 2)
assert.equal(saved.interventions.records.filter(r => r.sequence && r.action === 'propofol').length, 1)
assert.ok(panel(host))
assertCandidateHasNoControls()
assert.equal(candidate.page.document.querySelectorAll('.shared-scenario-question-modal').length, 1)
await candidate.click('.shared-scenario-runtime-question input')
await candidate.click('.shared-scenario-runtime-question button')
// Deliver the wake poll before testing the first-answer receipt. The host
// must not consume the answer before the duplicate submission below.
await candidate.poll()
assert.equal(saved.scenario.answer, 'yes')
await call('follow', { claim, scenario: { ...response, optionId: 'no' } })
assert.equal(saved.scenario.answer, 'yes')
await poll(5)
assert.equal(saved.scenario.visit, 3)
assertCandidateHasNoControls()
assert.equal(candidate.page.document.querySelector('.shared-scenario-question-modal'), null)
assert.match(panel(host).textContent, /1 correct of 1 answered/)
assert.equal(host.entries().filter(r => r.event_type === 'scenario.stage_committed').length, 3)
// A replay from the previous visit cannot alter this stage.
await call('follow', { claim, scenario: response })
assert.equal(saved.scenario.answer, undefined)
await host.click('.shared-scenario-trigger-row.manual')
await poll(3)
assert.equal(saved.scenario.view.complete, true)
assertCandidateHasNoControls()
await checkSessionButtons(candidate, [])
await closeSessions(candidate)
assert.equal(host.entries().filter(r => r.event_type === 'scenario.completed').length, 1)
await host.click('.shared-scenario-runtime-panel button')
await poll(3)
assert.equal(saved.scenario.view, null)
assert.equal(panel(candidate), null)
await launch(host)
await poll(3)
assert.notEqual(saved.scenario.runId, runId)
const force = panel(host).querySelector('button.forceable')
assert.ok(force)
await host.act(async () => force.dispatchEvent(new host.page.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })))
await host.wait(850)
await poll(7)
assert.equal(saved.scenario.visit, 2)
assert.equal(saved.interventions.records.filter(r => r.sequence && r.action === 'propofol').length, 2)
assert.equal(saved.interventions.records.filter(r => r.sequence && r.action === 'propofol').at(-1).actor, 'instructor')
const afterForce = await host.close()
host = await monitor('instructor', remote, afterForce)
await poll(4)
assert.equal(saved.interventions.records.filter(r => r.sequence && r.action === 'propofol').length, 2)
assert.equal(saved.scenario.visit, 2)
const select = panel(host).querySelector('select')
await host.act(async () => {
  select.value = 'final'
  select.dispatchEvent(new host.page.Event('change', { bubbles: true }))
})
await poll(3)
assert.equal(saved.scenario.visit, 3)
assert.equal(saved.scenario.view.stage, 'Final')
// A derived response inherits the depth override, not the immediate default.
const depthPlan = saved.snapshot.scenarioRamp
assert.deepEqual(depthPlan.tracks.map(({ path }) => path), [
  'anaestheticPhysiology.depthOfAnaesthesia', 'heartRate', 'systolicPressure', 'diastolicPressure',
  'respiratory.spontaneousRespiratoryRate',
])
assert.ok(depthPlan.tracks.every(track => track.duration === 7.5))
await advanceBoth(25)
await poll(3)
for (const { page } of [host, candidate]) {
  const progress = (page.testElapsed - depthPlan.start) / 7.5
  assert.ok(progress > 0 && progress < 1)
  for (const { path, from } of depthPlan.tracks) {
    const read = state => path.split('.').reduce((value, key) => value[key], state)
    const expected = from + (read(saved.snapshot.patient) - from) * progress
    assert.ok(Math.abs(read(page.testEffective) - expected) < 0.001, path)
  }
}
// Reset invalidates both the scenario and the associated display generation.
let reset
await host.act(async () => { reset = host.page.resetLinked() })
await poll(4)
assert.equal(await reset, true)
assert.equal(saved.scenario, undefined)
assert.equal(panel(host), null)
assert.equal(panel(candidate), null)
assert.equal(saved.interventions.generation, 1)
assert.equal(saved.snapshot.scenarioRamp, undefined)
for (const { page } of [host, candidate]) {
  assert.equal(page.testEffective.anaestheticPhysiology.depthOfAnaesthesia, 3)
  assert.equal(page.testEffective.heartRate, saved.snapshot.patient.heartRate)
}
await launch(host)
await poll(3)
assert.equal(saved.scenario.generation, 1)
await advanceBoth(126)
await poll(3)
assert.equal(saved.snapshot.scenarioRamp, undefined)
for (const { page } of [host, candidate]) {
  assert.equal(page.testEffective.heartRate, 120)
  assert.equal(page.testEffective.temperatureC, 35.8)
  assert.equal(page.testEffective.anaestheticGases.fiSevoPercent, 2)
}
const oldScope = saved.scenario.scope
const nextClaim = 'd'.repeat(64)
assert.equal((await call('join', { claim: nextClaim, ticket })).status, 200)
assert.equal(saved.scenario, undefined)
assert.equal((await call('follow', { claim, scenario: response })).status, 410)
await candidate.close()
await call('follow', { claim: nextClaim, sequence: saved.sequence })
await host.poll()
assert.notEqual(saved.candidateDisplay.scope, oldScope)
assert.equal(panel(host), null)
assert.equal(saved.scenario, undefined)
await host.close()
Date.now = realNow
console.log('V3 Simulation scenario tests passed')
