import assert from 'node:assert/strict'
import { SessionV3Room } from '../worker/sessionV3Room.mjs'
import { monitor } from './fixtures/anaesth-monitor.mjs'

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
  room, session, async exchange(action, body, reply) {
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
    initial.appliedVariableIds = ['heartRate', 'monitorInvasiveBloodPressure']
    initial.snapshot.monitoring = { invasiveBloodPressure: true, bis: true }
    initial.notes = 'Private teaching notes'
    initial.triggers = []
    next.appliedVariableIds = ['heartRate', 'monitorInvasiveBloodPressure']
    next.snapshot.monitoring = { invasiveBloodPressure: false }
    next.triggers = [{ type: 'question-correct' }]
    next.content = { kind: 'question', question: { title: 'What next?', kind: 'mcq', body: 'Choose', explanation: 'Private rationale',
      correctOptionId: 'yes', options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] } }
    scenario.definition.stages.push({ ...next, id: 'final', name: 'Final', content: { kind: 'state' },
      appliedVariableIds: [], triggers: [{ type: 'manual' }] })
    scenario.definition.branches = [{ id: 'drug', fromStageId: initial.id, toStageId: next.id,
      trigger: { type: 'edusim-action', actor: 'candidate', actionId: 'propofol' } }]
  },
}
const launch = m => m.act(async () => m.page.dispatchEvent(new m.page.CustomEvent('loppjusim:run-scenario', {
  detail: { definition: m.page.scenarioDefinition, simulationTime: 0 },
})))
const panel = m => m.page.document.querySelector('.shared-scenario-runtime-panel')
let host = await monitor('instructor', remote)
let candidate = await monitor('candidate', remote)
const poll = async (count = 1) => {
  for (let n = 0; n < count; n++) { await host.poll(); await candidate.poll() }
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
assert.doesNotMatch(panel(candidate).textContent, /Private|Override|End scenario/)
// The instructor's intervention is not a candidate trigger.
await host.drug('Atropine')
await poll(5)
assert.equal(saved.scenario.visit, 1)
await candidate.drug('Propofol')
await poll(6)
assert.equal(saved.scenario.visit, 2)
assert.equal(saved.candidateDisplay.revision, 2)
assert.equal(candidate.displays()[1], false)
assert.equal(saved.interventions.records.filter(r => r.sequence && r.action === 'propofol').length, 1)
assert.equal(panel(host).querySelector('input').disabled, true)
assert.doesNotMatch(panel(candidate).textContent, /Private/)
const stageLog = () => host.entries().filter(r => r.event_type === 'scenario.stage_committed')
const runId = saved.scenario.runId
const response = { scope: saved.scenario.scope, generation: 0, runId, visit: 2, optionId: 'yes' }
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
await candidate.click('.shared-scenario-runtime-question input')
await candidate.click('.shared-scenario-runtime-question button')
await candidate.wait(20)
assert.equal(saved.scenario.answer, 'yes')
await call('follow', { claim, scenario: { ...response, optionId: 'no' } })
assert.equal(saved.scenario.answer, 'yes')
await poll(5)
assert.equal(saved.scenario.visit, 3)
assert.match(panel(host).textContent, /1 correct of 1 answered/)
assert.equal(host.entries().filter(r => r.event_type === 'scenario.stage_committed').length, 3)
// A replay from the previous visit cannot alter this stage.
await call('follow', { claim, scenario: response })
assert.equal(saved.scenario.answer, undefined)
await host.click('.shared-scenario-trigger-row.manual')
await poll(3)
assert.equal(saved.scenario.view.complete, true)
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
// Reset invalidates both the scenario and the associated display generation.
let reset
await host.act(async () => { reset = host.page.resetLinked() })
await poll(4)
assert.equal(await reset, true)
assert.equal(saved.scenario, undefined)
assert.equal(panel(host), null)
assert.equal(panel(candidate), null)
assert.equal(saved.interventions.generation, 1)
await launch(host)
await poll(3)
assert.equal(saved.scenario.generation, 1)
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
console.log('V3 Simulation scenario tests passed')
