import assert from 'node:assert/strict'
import { build } from 'esbuild'

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * from './src/teaching/scenario/scenarioFile'
    export * from './src/teaching/scenario/execution'
    export * from './src/teaching/scenario/executionDocument'
    export * from './src/scenario-builder/modules/ventilator/defaultScenario'
    export * from './src/scenario-builder/modules/ventilator/runtimeModeAuthoringAdapter'
    export * from './src/scenario-builder/modules/edumon/authoringAdapter'
    export * from './src/eduvent/scenarioCodec'
    export * from './src/edumon/scenarioTypes'
  ` },
  bundle: true, write: false, platform: 'node', format: 'esm', jsx: 'automatic',
  define: { 'import.meta.env': '{}' },
  plugins: [{ name: 'no-network', setup(build) {
    build.onResolve({ filter: /\/session\/supabase$/ }, () => ({ path: 'supabase', namespace: 'stub' }))
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const supabase = {}' }))
  } }],
})
const { parseScenarioFile, serializeScenarioFile, createScenarioExecution, executionDocument, prepareScenario, scenarioCapabilities, createDefaultVentilatorScenario,
  createRuntimeAwareVentilatorAuthoringAdapter, createEdumonAuthoringAdapter, EDUVENT_SCENARIO_CODEC, createStaticEdumonScenario } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))

const teacher = 'teacher', learner = 'learner'
const scope = (mode = 'simulation', product = 'anaesth') => ({
  mode, product, definitionId: 'case', revision: 'r1', sessionId: 'session', runId: 'run', generation: 1,
  instructorId: mode === 'self-directed' ? null : teacher, learnerId: mode === 'standalone' ? null : learner,
})
const trigger = (type, extra = {}) => ({ id: type, type, ...extra })
const manual = trigger('manual')
const time = trigger('time', { seconds: 5 })
const action = trigger('clinical-action', { actor: 'candidate', actionId: 'bleeding' })
const change = trigger('action', { actor: 'instructor', parameter: 'heartRate' })
const path = (id, fromStageId, toStageId, triggers, priority = 0, triggerMode = 'any') =>
  ({ id, fromStageId, toStageId, trigger: triggers[0], triggers, priority, triggerMode, enabled: true })
const question = { kind: 'mcq', body: 'Choose', title: null, explanation: null, correctOptionId: 'yes',
  options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] }
const stage = (id, snapshot, extras = {}) => ({ id, name: id, snapshot, notes: '', kind: 'state', triggers: [], ...extras })
const doc = (product, stages, branches = []) => ({ schemaVersion: 1, product, name: 'Case', description: '', stages, branches })
const envelope = (run, intent, id) => {
  const { visit, commandIds } = run.checkpoint()
  return { ...intent, key: run.key, visit, sequence: commandIds.length + 1, id: id ?? 'event-' + commandIds.length }
}
const send = (run, actor, intent, id, automatic) => run.commit(actor, envelope(run, intent, id), automatic)
function deny(run, actor, intent) {
  const before = run.checkpoint()
  assert.equal(send(run, actor, intent), null)
  assert.deepEqual(run.checkpoint(), before)
}
const start = { kind: 'start' }, finish = { kind: 'finish' }
const observe = { kind: 'observe', event: { kind: 'action', actionId: 'bleeding' } }
const parameter = { kind: 'observe', event: { kind: 'parameter', parameter: 'heartRate' } }
const override = stageId => ({ kind: 'override', stageId })
const force = { kind: 'force', pathId: 'clinical', actionId: 'bleeding' }
const answer = optionId => ({ kind: 'answer', optionId })
const choice = pathId => ({ kind: 'choose', pathId })

// Exercise real Studio adapters and the MV persistence codec, not mock conversions.
const seed = createDefaultVentilatorScenario()
const adapters = [createRuntimeAwareVentilatorAuthoringAdapter(seed), createEdumonAuthoringAdapter('anaesth', 'Anaesth'),
  createEdumonAuthoringAdapter('icu', 'ITU')]
const capsFor = adapter => scenarioCapabilities(adapter, adapter.product === 'anaesth' ? ['bleeding'] : [], [])
for (const adapter of adapters) {
  const { product } = adapter
  const mv = product === 'mv'
  const snapshot = adapter.emptySnapshot()
  if (product === 'anaesth') snapshot.monitoring = { invasiveBloodPressure: true, bis: false }
  const caps = capsFor(adapter)
  const staticCase = mv ? seed : createStaticEdumonScenario('static', 'Static', snapshot)
  const staticDoc = executionDocument(adapter, 'Static', staticCase)
  const staticRun = createScenarioExecution(scope('standalone', product), staticDoc, caps)
  send(staticRun, teacher, start)
  const resumed = createScenarioExecution(scope('standalone', product), executionDocument(adapter, 'Static', staticCase), caps, staticRun.checkpoint())
  assert.equal(send(resumed, teacher, finish).complete, true)
  const variable = mv ? 'ventilator.peep' : 'heartRate'
  const observed = mv ? trigger('action', { actor: 'candidate', parameter: 'device.freeze-waveform' })
    : product === 'icu' ? trigger('action', { actor: 'candidate', parameter: 'temperatureC' }) : action
  const linear = { mode: 'linear', durationSeconds: 12 }
  const source = doc(product, [
    stage('a', snapshot, { appliedVariableIds: [variable], transition: linear, transitionOverrides: { [variable]: linear } }),
    stage('b', snapshot, { kind: 'question', question }),
  ], [path('clinical', 'a', 'b', [observed, time], 5, 'all')])
  source.supportedModes = ['standalone', 'simulation']
  const exported = serializeScenarioFile(source)
  assert.equal(JSON.parse(exported).format, 'loppjusim-scenario')
  assert.deepEqual(parseScenarioFile(exported, product), source)
  assert.throws(() => parseScenarioFile(exported.replace('loppjusim-scenario', 'old-format'), product), /Unsupported/)
  assert.throws(() => parseScenarioFile(exported, product === 'mv' ? 'anaesth' : 'mv'), /wrong simulator/)
  const stored = adapter.fromDocument(source)
  if (product === 'anaesth') {
    const unassigned = structuredClone(stored)
    const branch = unassigned.definition.branches[0]
    delete branch.trigger.actor
    delete branch.triggers[0].actor
    const converted = executionDocument(adapter, 'Case', unassigned)
    assert.equal(converted.branches[0].triggers[0].actor, 'either')
    assert.equal(adapter.fromDocument(converted).definition.branches[0].trigger.actor, 'either')
  }
  assert.equal(stored.schemaVersion, mv ? 9 : 3)
  const persisted = JSON.parse(JSON.stringify(mv ? EDUVENT_SCENARIO_CODEC.encode(stored) : stored))
  const converted = executionDocument(adapter, 'Case', mv ? EDUVENT_SCENARIO_CODEC.decode(persisted) : persisted)
  assert.deepEqual(converted.supportedModes, source.supportedModes)
  assert.throws(() => prepareScenario(converted, caps, 'self-directed'), /mode/)
  const normal = prepareScenario(converted, caps, 'standalone')
  assert.deepEqual(normal.stages[0].appliedVariableIds, [variable])
  assert.deepEqual(normal.stages[0].transitionOverrides, { [variable]: linear })
  assert.deepEqual(normal.stages[0].snapshot.monitoring, snapshot.monitoring)
  assert.deepEqual(normal.stages[1].question, question)
  assert.equal(normal.branches.length, 1)
  assert.equal(normal.branches[0].triggerMode, 'all')
  assert.equal(normal.branches[0].triggers[0].actor, 'candidate')
  assert.equal(normal.branches[0].triggers[1].seconds, 5)
  if (mv) assert.deepEqual(normal.stages[0].triggers, [])
  // Ordinary Studio conversion retains its previous editing semantics.
  assert.equal(adapter.toDocument('Case', persisted).branches.length, mv ? 1 : 2)
  const run = createScenarioExecution(scope('simulation', product), normal, caps)
  assert.equal(send(run, teacher, start).entry.id, 'a')
  deny(run, teacher, choice('clinical'))
  const event = mv || product === 'icu' ? { kind: 'observe', event: { kind: 'parameter', parameter: observed.parameter } } : observe
  assert.equal(send(run, learner, event).entry, null)
  assert.equal(send(run, teacher, { kind: 'evaluate' }, undefined, t => t.type === 'time').to, 'b')
  assert.equal(send(run, learner, answer('yes')).complete, true)

  const legacy = mv ? { ...seed, schemaVersion: 1, kind: 'dynamic', stages: [
    { id: 'a', name: 'A', snapshot, advanceTrigger: { type: 'time', seconds: 5 } },
    { id: 'b', name: 'B', snapshot },
  ] } : createStaticEdumonScenario('old', 'Old', snapshot)
  if (!mv) {
    legacy.kind = 'dynamic'
    legacy.definition.stages[0].triggers = [{ type: 'time', seconds: 5 }]
    legacy.definition.stages.push({ ...legacy.definition.stages[0], id: 'b', triggers: [] })
  }
  const old = executionDocument(adapter, 'Old', mv ? EDUVENT_SCENARIO_CODEC.decode(legacy) : legacy)
  assert.equal(old.branches.length, 0)
  assert.equal(old.stages[0].triggers[0].type, 'time')
  const oldRun = createScenarioExecution(scope('standalone', product), old, caps)
  send(oldRun, teacher, start)
  assert.equal(send(oldRun, teacher, { kind: 'evaluate' }, undefined, t => t.seconds === 5).to, 'b')
  console.log(product, 'legacy and current scenarios passed')
}

const caps = { ...capsFor(adapters[1]), learnerChoices: ['learner'] }
const testCase = doc('anaesth', [
  stage('a', {}), stage('b', {}), stage('c', {}, { kind: 'question', question }),
], [
  path('clinical', 'a', 'b', [action, change], 2, 'all'),
  path('manual', 'a', 'b', [manual]),
  path('learner', 'a', 'c', [manual]),
  path('return', 'b', 'a', [manual]),
  { ...path('disabled', 'a', 'c', [action], -1), enabled: false },
])
const open = (mode = 'simulation', saved) => createScenarioExecution(scope(mode), testCase, caps, saved)
for (const mode of ['standalone', 'simulation', 'teaching', 'self-directed']) {
  const run = open(mode)
  const writer = mode === 'simulation' || mode === 'standalone' ? teacher : learner
  const other = writer === teacher ? learner : teacher
  deny(run, other, start)
  deny(run, 'display', start)
  deny(run, 'unknown', start)
  assert.equal(send(run, writer, start).entry.id, 'a')
  deny(run, writer, start)
  deny(run, learner, force)
  deny(run, learner, override('c'))
  deny(run, learner, choice('manual'))
  deny(run, 'display', observe)
  deny(run, 'other-learner', answer('yes'))
  deny(run, writer, choice('disabled'))
  deny(run, writer, override('missing'))
  deny(run, writer, { kind: 'evaluate', role: 'instructor', targetStageId: 'c' })
  if (mode === 'self-directed') {
    deny(run, teacher, force)
    deny(run, teacher, override('c'))
    deny(run, teacher, choice('manual'))
  }
  if (mode === 'teaching' || mode === 'self-directed') {
    assert.equal(send(run, learner, choice('learner')).to, 'c')
  } else {
    deny(run, learner, choice('learner'))
    deny(run, learner, { kind: 'evaluate' })
    assert.equal(send(run, teacher, choice('manual')).to, 'b')
    assert.equal(send(run, teacher, override('c')).executeActionId, undefined)
  }
  deny(run, writer, finish)
  deny(run, writer, answer('unknown'))
  const respondent = mode === 'standalone' ? teacher : learner
  deny(run, respondent === teacher ? learner : teacher, answer('yes'))
  assert.equal(send(run, respondent, answer('yes')).complete, true)
  assert.deepEqual(run.score(), { correct: 1, answered: 1 })
  deny(run, respondent, answer('no'))
  assert.deepEqual(open(mode, JSON.parse(JSON.stringify(run.checkpoint()))).score(), run.score())
}
console.log('Four teaching modes: authority, authored choices, terminal MCQs and recovery passed')

const frame = { kind: 'evaluate', observations: [
  { kind: 'parameter', parameter: 'heartRate' }, { kind: 'action', actionId: 'bleeding' },
] }
const competing = doc('anaesth', [stage('a', {}), stage('b', {}), stage('c', {})], [
  path('lower', 'a', 'b', [change], 10),
  path('higher', 'a', 'c', [{ ...action, actor: 'instructor' }, change], 1, 'all'),
])
const local = createScenarioExecution(scope('standalone'), competing, capsFor(adapters[1]))
send(local, teacher, start)
assert.equal(send(local, teacher, frame).entry.id, 'c')
assert.equal(local.checkpoint().visit, 2)
const sim = open()
send(sim, teacher, start)
deny(sim, teacher, frame)
deny(sim, learner, { ...force, role: 'instructor' })
deny(sim, teacher, { ...force, actionId: 'unknown' })
deny(sim, teacher, { ...force, pathId: 'disabled' })
deny(sim, teacher, { ...force, pathId: 'manual' })
const first = envelope(sim, observe)
assert.equal(sim.commit(teacher, first).entry, null) // wrong actor for the action
assert.equal(send(sim, learner, parameter).entry, null) // wrong actor for the variable
const observed = envelope(sim, observe)
assert.equal(sim.commit(learner, observed).entry, null)
assert.equal(sim.commit(learner, observed), null)
let restored = open('simulation', JSON.parse(JSON.stringify(sim.checkpoint())))
assert.equal(restored.commit(learner, observed), null)
assert.equal(restored.commit(learner, { ...observed, sequence: observed.sequence + 1 }), null)
assert.equal(restored.commit(teacher, { ...envelope(restored, parameter), sequence: 99 }), null)
const accepted = send(restored, teacher, parameter)
assert.equal(accepted.entry.id, 'b')
assert.equal(accepted.executeActionId, undefined)
assert.equal(accepted.visit, 2)
deny(restored, teacher, force)
assert.equal(send(restored, teacher, choice('return')).visit, 3)
assert.equal(restored.commit(learner, { ...observed, sequence: 6, id: 'late' }), null)
assert.equal(send(restored, teacher, parameter).entry, null)
const forced = envelope(restored, force)
const effect = restored.commit(teacher, forced)
assert.equal(effect.to, 'b')
assert.equal(effect.executeActionId, 'bleeding')
restored = open('simulation', JSON.parse(JSON.stringify(restored.checkpoint())))
assert.equal(restored.commit(teacher, forced), null)
assert.equal(restored.checkpoint().stageId, 'b')
assert.equal('executeActionId' in restored.checkpoint(), false)
assert.equal(send(restored, teacher, override('a')).executeActionId, undefined)
assert.equal(send(restored, teacher, override('c')).executeActionId, undefined)
assert.deepEqual(restored.score(), { correct: 0, answered: 0 })
console.log('Actor filters, ALL, disabled paths, explicit execution, cycles and stale retries passed')

const pending = sim.checkpoint()
for (const field of ['runId', 'revision', 'definitionId', 'sessionId', 'generation', 'instructorId', 'learnerId']) {
  const other = { ...scope(), [field]: field === 'generation' ? 2 : 'other' }
  assert.throws(() => createScenarioExecution(other, testCase, caps, pending), /checkpoint/)
}
for (const patch of [{ facts: [{ kind: 'action', actor: 'display', actionId: 'bleeding' }] }, { media: ['media-ended'] }, { complete: 1 }, { visit: 99 }, { stageId: 'missing' }, { version: 2 }, { commandIds: ['a', 'a', 'a'] }]) {
  assert.throws(() => open('simulation', { ...pending, ...patch }), /checkpoint/)
}
assert.throws(() => createScenarioExecution({ ...scope(), instructorId: null }, testCase, caps), /scope/)
assert.throws(() => createScenarioExecution({ ...scope('self-directed'), instructorId: teacher }, testCase, caps), /scope/)
assert.throws(() => createScenarioExecution({ ...scope(), product: 'icu' }, testCase, caps), /product/)
const left = open('teaching')
const right = createScenarioExecution({ ...scope('teaching'), learnerId: 'other-learner' }, testCase, caps)
send(left, learner, start)
send(right, 'other-learner', start)
assert.equal(right.commit(teacher, envelope(left, override('b'))), null)
deny(right, learner, choice('learner'))
send(left, teacher, override('b'))
assert.equal(right.checkpoint().stageId, 'a')
assert.throws(() => open('teaching', right.checkpoint()), /checkpoint/)
console.log('Run identity, reset generation and individual Classroom isolation passed')

const branchCase = doc('anaesth', [
  stage('a', {}, { triggers: [time] }), stage('b', {}), stage('c', {}),
], [
  path('lower', 'a', 'b', [action], 10),
  path('first', 'a', 'c', [change, action], 1),
  path('tie', 'a', 'b', [action], 1),
])
const priority = createScenarioExecution(scope(), branchCase, capsFor(adapters[1]))
send(priority, teacher, start)
assert.equal(send(priority, learner, observe, undefined, () => true).to, 'c')
assert.equal(branchCase.branches[0].id, 'lower')
for (const patch of [{ toStageId: 'missing' }, { fromStageId: 'missing' }, { id: 'tie' }, { priority: NaN }]) {
  const invalid = structuredClone(branchCase)
  Object.assign(invalid.branches[0], patch)
  assert.throws(() => prepareScenario(invalid, capsFor(adapters[1]), 'simulation'), /path/)
}
const incompatible = doc('mv', [stage('a', {}), stage('b', {})], [path('drug', 'a', 'b', [action])])
assert.throws(() => prepareScenario(incompatible, capsFor(adapters[0]), 'standalone'), /action/)
assert.throws(() => prepareScenario(doc('icu', [stage('a', {}, { appliedVariableIds: ['fiSevoPercent'] })]), capsFor(adapters[2]), 'standalone'), /variable/)
assert.throws(() => prepareScenario(doc('icu', [stage('a', { monitoring: { bis: true } })]), capsFor(adapters[2]), 'standalone'), /monitoring/)
assert.throws(() => prepareScenario({ ...branchCase, supportedModes: ['standalone'] }, capsFor(adapters[1]), 'simulation'), /mode/)
assert.throws(() => prepareScenario(branchCase, { ...caps, learnerChoices: ['first'] }, 'simulation'), /choice/)
console.log('ANY, priority, ties, linear fallback precedence and incompatible products passed')

for (const [q, option, destination, expected] of [
  [question, 'yes', 'correct', { correct: 1, answered: 1 }],
  [question, 'no', 'other', { correct: 0, answered: 1 }],
  [{ ...question, kind: 'poll' }, 'yes', 'other', { correct: 0, answered: 0 }],
  [{ ...question, correctOptionId: 'absent' }, 'yes', 'other', { correct: 0, answered: 0 }],
]) {
  const quiz = doc('anaesth', [stage('q', {}, { kind: 'question', question: q }), stage('correct', {}), stage('other', {})], [
    path('correct', 'q', 'correct', [trigger('question-correct')]),
    path('other', 'q', 'other', [trigger('question-any')], 1),
  ])
  const attempt = createScenarioExecution(scope('self-directed'), quiz, capsFor(adapters[1]))
  send(attempt, learner, start)
  assert.equal(send(attempt, learner, answer(option)).to, destination)
  assert.deepEqual(attempt.score(), expected)
}
const revisited = open()
send(revisited, teacher, start)
send(revisited, teacher, override('c'))
send(revisited, teacher, override('a'))
assert.deepEqual(revisited.score(), { correct: 0, answered: 0 })
const repeat = doc('anaesth', [stage('q', {}, { kind: 'question', question }), stage('next', {})], [
  path('on-answer', 'q', 'next', [trigger('question-any')]), path('back', 'next', 'q', [manual]),
])
const back = createScenarioExecution(scope(), repeat, capsFor(adapters[1]))
send(back, teacher, start)
send(back, learner, answer('no'))
send(back, teacher, choice('back'))
deny(back, learner, answer('yes'))
assert.deepEqual(back.score(), { correct: 0, answered: 1 })
const media = doc('anaesth', [stage('clip', {}, { kind: 'media', media: { mediaKind: 'video', storagePath: 'clip.mp4', title: 'Clip', mimeType: 'video/mp4' } }), stage('end', {})], [
  path('clip-complete', 'clip', 'end', [trigger('media-acknowledged'), trigger('media-ended')], 0, 'all'),
])
const viewing = createScenarioExecution(scope('self-directed'), media, capsFor(adapters[1]))
send(viewing, learner, start)
assert.equal(send(viewing, learner, { kind: 'media-ended' }).entry, null)
deny(viewing, learner, { kind: 'media-ended' })
assert.equal(send(viewing, learner, { kind: 'media-acknowledged' }).entry.id, 'end')
console.log('Scored questions, polls, revisits, media and separate instructor overrides passed')
