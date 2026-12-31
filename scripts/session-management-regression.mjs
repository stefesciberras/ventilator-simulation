import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents: `
      export * from './src/session-management/modes.ts'
      export * from './src/session-management/assessment.ts'
      export * from './src/core/localRunScope.ts'
      export * from './src/core/sessionAccessPolicy.ts'
      export * from './src/teaching/session/productRuntimeMode.ts'
    `,
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const { modes, modeFromSearch, canPrepare, addParticipant, canSendIntervention, selectDisplay,
  updateClassroomRoster, recordAnswer, scoreSummary, localRunScope, scenarioStorageKey,
  productRuntimeMode, readPreferredRuntimeMode, savePreferredRuntimeMode, resolveParticipantAccessPolicy } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
assert.deepEqual(Object.values(modes).map(m => m.runtime), ['standalone', 'simulation', 'teaching', 'self-directed'])
for (const mode of Object.keys(modes)) {
  assert.equal(modeFromSearch('?sessionMode=' + mode), mode)
  assert.equal(canPrepare(mode, true), true)
  assert.equal(canPrepare(mode, false), mode === 'standalone' || mode === 'remote')
}
for (const search of ['', '?sessionMode=constructor', '?sessionMode=__proto__', '?mode=teaching', '?assignment=ABC12345']) {
  assert.equal(modeFromSearch(search), 'standalone')
}

// A preferred launch is not a negotiated session. A missing or malformed
// row cannot select Simulation for the transport, even with a saved preference.
assert.equal(readPreferredRuntimeMode(), 'teaching')
const preferences = new Map()
const events = []
globalThis.window = {
  localStorage: { getItem: key => preferences.get(key), setItem: (key, value) => preferences.set(key, value) },
  dispatchEvent: event => events.push(event.type),
}
savePreferredRuntimeMode('simulation')
assert.equal(readPreferredRuntimeMode(), 'simulation')
assert.deepEqual(events, ['loppjusim-product-runtime-mode-change'])
assert.equal(preferences.get('loppjusim.product-session-runtime-mode'), 'simulation')
delete globalThis.window
for (const state of [null, {}, 'simulation', { runtimeMode: 'self-directed' }, { runtimeMode: 'standalone' }]) {
  assert.equal(productRuntimeMode(state), 'teaching')
  assert.equal(productRuntimeMode(state, 'simulation'), 'simulation')
}
assert.equal(productRuntimeMode({ runtimeMode: 'teaching' }, 'simulation'), 'teaching')
assert.equal(productRuntimeMode({ runtimeMode: 'simulation' }), 'simulation')
assert.equal(scenarioStorageKey('/edumon/icu'), 'loppjusim.scenario-runtime:/edumon/icu')

// Exercise the real shared policy, not a second copy of each simulator's
// conditions. These are ownership checks, not a live Classroom session.
const none = { owner: null, manual: null }
for (const product of ['mv', 'anaesth', 'icu']) {
  const scope = (role, runtimeMode, id, search = '', active = false, external = false) =>
    localRunScope(product, { role, runtimeMode, session: id ? { id } : null },
      new URLSearchParams(search), active, external)
  const standalone = product + ':standalone'
  for (const preferred of ['standalone', 'simulation', 'teaching']) {
    assert.deepEqual(scope('standalone', preferred), { owner: standalone, manual: standalone })
    assert.deepEqual(scope('standalone', preferred, null, '', false, true), none)
  }
  for (const role of ['instructor', 'candidate']) {
    assert.deepEqual(scope(role, modes.simulation.runtime, 'room'), none)
    assert.deepEqual(scope(role, modes.classroom.runtime), none)
    assert.deepEqual(scope(role, modes.remote.runtime, 'room'), none)
    for (const id of ['one', 'two']) {
      const owner = product + ':' + id + ':' + role
      assert.deepEqual(scope(role, modes.classroom.runtime, id), { owner, manual: owner })
      assert.deepEqual(scope(role, modes.classroom.runtime, id, '', true), { owner, manual: null })
    }
  }
  for (const search of ['?scenario=case', '?assignment=ABCD1234', '?assignment=']) {
    assert.deepEqual(scope('standalone', 'standalone', null, search), { owner: standalone, manual: null })
  }
  assert.deepEqual(scope('standalone', 'standalone', null, '', true), { owner: standalone, manual: null })
}
for (const mode of ['simulation', 'classroom', 'remote']) {
  const candidate = resolveParticipantAccessPolicy(modes[mode].runtime, 'candidate')
  assert.equal(candidate.patientControls, false)
  assert.equal(candidate.sessionControls, false)
  assert.equal(candidate.teachingControls, false)
  assert.equal(candidate.localWaveformFreeze, true)
}
const host = { id: 'alice', role: 'instructor' }
const learner = { id: 'bob', role: 'candidate' }
const screen = { id: 'display-a', role: 'display', view: 'Patient monitor' }
const empty = { mode: 'simulation', product: 'anaesth', participants: [] }
assert.throws(() => addParticipant(empty, learner))
const hosted = addParticipant(empty, host)
assert.throws(() => addParticipant(hosted, { ...host, id: 'second' }))
const shared = addParticipant(hosted, learner)
assert.throws(() => addParticipant(shared, { ...learner, id: 'second' }))
assert.throws(() => addParticipant(shared, { ...screen, view: 'Ventilator' }))
const withScreens = addParticipant(addParticipant(shared, screen), { ...screen, id: 'display-b' })
const changed = selectDisplay(withScreens, 'display-a', 'Trends')
assert.deepEqual(changed.participants, [host, learner, { ...screen, view: 'Trends' }, { ...screen, id: 'display-b' }])
assert.equal(withScreens.participants[2].view, 'Patient monitor')
assert.throws(() => selectDisplay(changed, learner.id, 'Trends'))
assert.equal(canSendIntervention('simulation', screen), false)
assert.equal(canSendIntervention('simulation', learner), true)
assert.equal(canSendIntervention('classroom', learner), false)
const classroom = { ...shared, mode: 'classroom' }
assert.equal(addParticipant(classroom, { ...learner, id: 'second' }).participants.length, 3)
assert.throws(() => addParticipant(classroom, screen))
const joined = updateClassroomRoster([], { participantId: 'one', name: 'Jo', stageIndex: null, screen: 'private', patient: {} })
assert.deepEqual(joined, [{ participantId: 'one', name: 'Jo', stageIndex: null }])
const progressed = updateClassroomRoster(joined, { ...joined[0], stageIndex: 2 })
assert.equal(progressed.length, 1)
assert.equal(progressed[0].stageIndex, 2)
assert.throws(() => updateClassroomRoster(joined, { ...joined[0], stageIndex: -1 }))
const mcq = { kind: 'mcq', options: [{ id: 'a' }, { id: 'b' }], correctOptionId: 'a' }
const first = recordAnswer(new Map(), 1, mcq, true)
const second = recordAnswer(first, 3, mcq, false)
assert.deepEqual(scoreSummary(second), { correct: 1, answered: 2 })
assert.equal(recordAnswer(second, 3, mcq, true), second)
assert.equal(recordAnswer(second, 4, { ...mcq, kind: 'poll' }, true), second)
assert.equal(recordAnswer(second, 5, { ...mcq, correctOptionId: null }, true), second)
assert.equal(recordAnswer(second, 6, { ...mcq, correctOptionId: 'missing' }, true), second)
assert.deepEqual(scoreSummary(first), { correct: 1, answered: 1 })
console.log('Session management modes, participant limits, display isolation, classroom privacy and MCQ scoring passed')
