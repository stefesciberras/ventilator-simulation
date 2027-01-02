import assert from 'node:assert/strict'
import { monitor } from './fixtures/anaesth-monitor.mjs'

const launch = '?scenario=case-1&mode=standalone'
const storedKey = 'loppjusim.scenario-runtime:/edumon/ana'
const stageLog = m => m.entries().filter(row => row.event_type === 'scenario.stage_committed')
const doses = m => m.diagnostics().history.filter(row => row.actionId === 'propofol' && row.type === 'activate')
const checkpoint = m => m.savedCase().standalone.checkpoint
const options = {
  standaloneTest: true,
  scenario: scenario => {
    const [initial, next] = scenario.definition.stages
    initial.triggers = []
    initial.snapshot.monitoring = { invasiveBloodPressure: true, bis: false, capnography: true, temperature: true }
    initial.appliedVariableIds.push('monitorInvasiveBloodPressure', 'monitorBis', 'monitorCapnography')
    next.snapshot.monitoring = { invasiveBloodPressure: false }
    next.appliedVariableIds = ['heartRate', 'monitorInvasiveBloodPressure']
    next.triggers = []
    const media = { ...next, id: 'media', name: 'Media', appliedVariableIds: [], content: {
      kind: 'media', media: { title: 'Image', mediaKind: 'image', storagePath: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', mimeType: 'image/png' },
    } }
    const question = { ...media, id: 'question', name: 'Question', content: {
      kind: 'question', question: { kind: 'mcq', title: 'Question', body: 'Choose', explanation: null, correctOptionId: 'yes',
        options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
    } }
    const path = (id, from, to, trigger) => ({ id, fromStageId: from, toStageId: to, trigger })
    scenario.definition.stages.push(media, question)
    scenario.definition.branches = [
      path('drug', initial.id, next.id, { type: 'clinical-action', actor: 'either', actionId: 'propofol' }),
      path('manual', next.id, media.id, { type: 'manual' }),
      path('media', media.id, question.id, { type: 'media-acknowledged' }),
    ]
  },
}
const open = async (stored = {}, opts = options, search = '', module = 'ana') => {
  const m = await monitor(undefined, opts, stored, search, module)
  await m.wait(30)
  return m
}
const launchCase = () => open({}, options, launch)
const hold = async m => {
  const button = m.page.document.querySelector('.shared-scenario-trigger-row.forceable')
  assert.ok(button, 'Missing forced trigger')
  await m.act(async () => button.dispatchEvent(new m.page.KeyboardEvent('keydown', { bubbles: true, key: 'Enter' })))
  await m.wait(850)
}
let m = await launchCase()
assert.deepEqual(m.displays(), [false, true, true, true])
assert.equal(checkpoint(m).visit, 1)
await m.advance(4)
const before = await m.close()
m = await open(before)
assert.equal(checkpoint(m).visit, 1)
await hold(m)
assert.equal(checkpoint(m).visit, 2)
assert.equal(doses(m).length, 1)
assert.equal(m.entries().filter(r => r.event_type === 'action.drug.activate').length, 1)
assert.equal(stageLog(m).length, 2)
assert.deepEqual(m.displays(), [false, false, true, true])
await m.toggleDisplay('inv-bp')
await m.pause()
const after = await m.close()
m = await open(after)
assert.equal(m.paused(), true)
assert.equal(doses(m).length, 1)
assert.equal(stageLog(m).length, 2)
assert.deepEqual(m.displays(), [false, true, true, true])
await m.click('.shared-scenario-trigger-row.manual')
assert.equal(checkpoint(m).visit, 2)
assert.match(m.page.document.querySelector('.paused-action-status').textContent, /Advance scenario queued/)
await m.pause()
await m.wait(30)
assert.equal(checkpoint(m).stageId, 'media')
const mediaButton = '.shared-scenario-runtime-media button'
const loadImage = async () => {
  const doc = m.page.document
  assert.equal(doc.querySelectorAll('.shared-scenario-media-modal').length, 1)
  assert.equal(doc.querySelector('.shared-scenario-runtime-panel img'), null)
  assert.equal(doc.querySelector(mediaButton).disabled, true)
  await m.act(async () => doc.querySelector('.shared-scenario-runtime-media img').dispatchEvent(new m.page.Event('load')))
  assert.equal(doc.querySelector(mediaButton).disabled, false)
}
await loadImage()
await m.click('[aria-label="Hide media"]')
assert.ok(m.page.document.querySelector('.shared-scenario-media-modal').closest('[hidden]'))
const reopenMedia = [...m.page.document.querySelectorAll('.shared-scenario-runtime-panel button')].find(b => b.textContent === 'Reopen media')
assert.ok(reopenMedia)
await m.act(async () => reopenMedia.click())
await m.pause()
await m.click(mediaButton)
assert.match(m.page.document.querySelector('.paused-action-status').textContent, /Acknowledge media queued/)
assert.equal(checkpoint(m).stageId, 'media')
const pausedMedia = await m.close()
m = await open(pausedMedia)
assert.equal(m.paused(), true)
await loadImage()
await m.pause()
await m.wait(30)
assert.equal(checkpoint(m).stageId, 'media')
assert.equal(doses(m).length, 1)
await m.click(mediaButton)
assert.equal(checkpoint(m).stageId, 'question')
const questionDialog = '.shared-scenario-question-modal'
assert.equal(m.page.document.querySelectorAll(questionDialog).length, 1)
assert.equal(m.page.document.querySelector('.shared-scenario-runtime-panel input'), null)
await m.click('[aria-label="Hide question"]')
assert.equal(m.page.document.querySelector(questionDialog), null)
const reopen = [...m.page.document.querySelectorAll('.shared-scenario-runtime-panel button')].find(b => b.textContent === 'Reopen question')
assert.ok(reopen)
await m.act(async () => reopen.click())
await m.wait(40)
assert.ok(m.page.document.querySelector(questionDialog))
await m.click('.shared-scenario-runtime-question input[value=yes], .shared-scenario-runtime-question input')
await m.click('.shared-scenario-runtime-question button')
assert.equal(checkpoint(m).complete, true)
assert.equal(checkpoint(m).answers[0].optionId, 'yes')
assert.equal(stageLog(m).length, 4)
assert.equal(m.entries().filter(row => row.event_type === 'scenario.manual_trigger').length, 0)
m = await open(await m.close())
assert.equal(checkpoint(m).complete, true)
assert.match(m.page.document.querySelector('.scenario-mcq-score').textContent, /1 correct of 1/)
assert.equal(m.page.document.querySelector(questionDialog), null)
assert.match(m.page.document.querySelector('.shared-scenario-runtime-answer').textContent, /Answer submitted: Yes/)
assert.equal(doses(m).length, 1)
assert.equal(stageLog(m).length, 4)
await m.close()
console.log('Anaesth: forced drug, display masks, paused recovery, manual path, media and first MCQ survived refresh.')

const receipt = JSON.parse(after.local[storedKey]).standalone.receipt
const pending = { [storedKey + ':pending']: JSON.stringify({ runId: checkpointFrom(after).scope.runId, id: receipt.id }) }
function checkpointFrom(stored) { return JSON.parse(stored.local[storedKey]).standalone }
m = await open({ ...before, ...pending })
assert.equal(m.savedCase(), null)
assert.match(m.page.document.body.textContent, /Scenario interrupted/)
assert.equal(doses(m).length, 0)
await m.close()
m = await open({ ...after, ...pending })
assert.equal(checkpoint(m).visit, 2)
assert.equal(doses(m).length, 1)
assert.equal(stageLog(m).length, 2)
await m.close()
m = await open(after, { ...options, learner: 'other' })
assert.equal(m.page.document.querySelector('.shared-scenario-runtime-question, .shared-scenario-runtime-triggers'), null)
assert.equal(doses(m).length, 0)
await m.close()
console.log('Interrupted intent is not retried; committed intent is not duplicated; another account cannot resume.')

m = await open({}, { standaloneTest: true }, launch, 'icu')
assert.equal(checkpoint(m).visit, 1)
await m.advance(70)
assert.equal(checkpoint(m).visit, 2)
m = await open(await m.close(), { standaloneTest: true }, '', 'icu')
assert.equal(checkpoint(m).visit, 2)
await m.close()
console.log('ITU: shared timer and recovery passed.')

m = await launchCase()
await m.drug('Propofol')
await m.wait(40)
assert.equal(checkpoint(m).visit, 2)
assert.equal(m.savedCase().standalone.receipt.intent, 'observe')
assert.equal(doses(m).length, 1)
m = await open(await m.close())
assert.equal(checkpoint(m).visit, 2)
assert.equal(doses(m).length, 1)
assert.equal(stageLog(m).length, 2)
await m.close()
console.log('An observed action advances without executing a second dose.')

// A new action during a pause is not a recorded dose or a stage entry.
m = await launchCase()
await m.pause()
const pausedTime = m.page.testElapsed
await m.drug('Propofol')
await m.drug('Atropine')
await m.advance(10)
assert.equal(m.page.testElapsed, pausedTime)
assert.match(m.page.document.querySelector('.paused-action-status').textContent, /queued for Resume · 2 pending/)
assert.equal(doses(m).length, 0)
assert.equal(checkpoint(m).visit, 1)
assert.equal(m.entries().filter(row => row.event_type === 'action.drug.activate').length, 0)
await m.pause()
await m.wait(50)
assert.equal(checkpoint(m).visit, 2)
assert.deepEqual(Array.from(m.diagnostics().history.filter(x => x.type === 'activate' && x.actionKind === 'drug'), x => x.actionId), ['propofol','atropine'])
assert.equal(m.page.document.querySelector('.paused-action-status'), null)
await m.pause()
await m.drug('Propofol')
await m.reset()
await m.wait(30)
assert.equal(m.page.document.querySelector('.paused-action-status'), null)
await m.close()

m = await launchCase()
await m.pause()
await m.drug('Propofol')
m = await open(await m.close())
assert.match(m.page.document.querySelector('.paused-action-status').textContent, /cancelled on reload/)
await m.pause()
await m.wait(40)
assert.equal(doses(m).length, 0)
assert.equal(checkpoint(m).visit, 1)
await m.close()
console.log('Standalone: new actions queued until resume, reset and reload cancel unsent actions.')

const condition = { standaloneTest: true, scenario: scenario => {
  scenario.definition.stages[0].triggers = [{ type: 'condition', metric: 'heartRate', operator: 'lt', value: 1 }]
} }
m = await open({}, condition, launch)
await hold(m)
assert.equal(checkpoint(m).visit, 2)
assert.equal(m.savedCase().standalone.receipt.intent, 'override')
assert.equal(checkpoint(m).answers.length, 0)
assert.equal(doses(m).length, 0)
assert.equal(stageLog(m).length, 2)
await m.close()
console.log('Instructor override advances without action or assessment credit.')

const event = { standaloneTest: true, scenario: scenario => {
  scenario.definition.stages[0].triggers = [{ type: 'clinical-action', actionId: 'surgery', actor: 'instructor' }]
} }
m = await open({}, event, launch)
await hold(m)
assert.equal(checkpoint(m).visit, 2)
const activeEvent = monitor => monitor.diagnostics().activeToggleActions.filter(row => row.actionId === 'surgery')
assert.equal(activeEvent(m).length, 1)
const eventState = activeEvent(m)
m = await open(await m.close(), event)
assert.deepEqual(structuredClone(activeEvent(m)), structuredClone(eventState))
assert.equal(stageLog(m).length, 2)
assert.equal(m.entries().filter(row => row.event_type === 'action.event.activate' && row.details.actionId === 'surgery').length, 1)
await m.close()
console.log('Active event restored as an instance, not a second activation.')

const videoCase = {
  standaloneTest: true,
  scenario: scenario => {
    options.scenario(scenario)
    const { stages, branches } = scenario.definition
    const clip = stages[2]
    delete clip.snapshot.monitoring
    clip.content.media = { title: 'Clip', mediaKind: 'video', storagePath: 'https://test.invalid/clip.webm', mimeType: 'video/webm' }
    stages.splice(0, 2)
    branches.splice(0, 2)
    branches[0].trigger = { type: 'media-ended' }
  },
}
const openClip = async (stored, search = '') => {
  const instance = await open(stored, videoCase, search, 'icu')
  const clip = instance.page.document.querySelector('.shared-scenario-media-modal video')
  assert.ok(clip)
  clip.pause = () => {}
  Object.defineProperty(clip, 'duration', { value: 10 })
  await instance.act(async () => {
    clip.dispatchEvent(new instance.page.Event('loadedmetadata'))
    clip.dispatchEvent(new instance.page.Event('loadeddata'))
  })
  return [instance, clip]
}
let clip
;[m, clip] = await openClip({}, launch)
assert.equal(checkpoint(m).stageId, 'media')
clip.currentTime = 4
await m.act(async () => clip.dispatchEvent(new m.page.Event('timeupdate')))
await m.pause()
const pausedClip = await m.close()
const savedClip = JSON.parse(pausedClip.local['loppjusim.scenario-runtime:/edumon/icu'])
assert.deepEqual(savedClip.playback, { runId: savedClip.standalone.scope.runId, visit: 1, seconds: 4 })
;[m, clip] = await openClip(pausedClip)
assert.equal(clip.currentTime, 4)
assert.equal(m.paused(), true)
assert.equal(stageLog(m).length, 1)
await m.pause()
assert.equal(checkpoint(m).stageId, 'media')
Object.defineProperty(clip, 'ended', { value: true })
await m.act(async () => {
  clip.dispatchEvent(new m.page.Event('playing'))
  clip.dispatchEvent(new m.page.Event('ended'))
  clip.dispatchEvent(new m.page.Event('ended'))
})
await m.wait(30)
assert.equal(checkpoint(m).stageId, 'question')
assert.equal(stageLog(m).length, 2)
assert.equal(m.savedCase().playback, undefined)
m = await open(await m.close(), videoCase, '', 'icu')
assert.equal(checkpoint(m).stageId, 'question')
assert.equal(stageLog(m).length, 2)
await m.close()
console.log('ITU: video playhead, paused recovery and exactly one completion path passed.')
