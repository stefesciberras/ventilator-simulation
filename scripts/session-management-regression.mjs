import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './src/session-management/modes.ts'; export * from './src/session-management/assessment.ts'",
    resolveDir: process.cwd(),
  },
  bundle: true, platform: 'node', format: 'esm', write: false,
})
const { modes, modeFromSearch, canPrepare, addParticipant, canSendIntervention, selectDisplay,
  updateClassroomRoster, recordAnswer, scoreSummary } =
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
