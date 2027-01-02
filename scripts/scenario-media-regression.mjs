import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import {createRoot} from 'react-dom/client'
    import {act} from 'react'
    import {SharedScenarioRuntimePanel} from './src/teaching/scenario/SharedScenarioRuntimePanel'
    import {PauseContext, usePauseGate} from './src/teaching/pausedActions'
    const root = createRoot(document.querySelector('#root'))
    function Fixture({paused, learner, ...props}) {
      const pause = usePauseGate(paused, learner, 'local')
      return <PauseContext.Provider value={pause.gate}>
        <SharedScenarioRuntimePanel scenarioName="Test" stageName="Media" stageCount={2} stageNumber={1} {...props} />
        {pause.toast}
      </PauseContext.Provider>
    }
    window.fixture = {act, render: props => root.render(<Fixture {...props}/>), unmount: () => root.unmount()}
  ` },
  bundle: true, write: false, format: 'iife', outdir: 'media-test', jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  plugins: [{ name: 'local-only', setup(build) {
    build.onResolve({ filter: /\/session\/supabase$/ }, () => ({ path: 'supabase', namespace: 'stub' }))
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const supabase = window.mock' }))
  } }],
})
const source = bundle.outputFiles.find(file => file.path.endsWith('.js')).text
const { window: w } = new JSDOM('<div id="root"></div>', { url: 'https://test.invalid', runScripts: 'outside-only' })
w.IS_REACT_ACT_ENVIRONMENT = true
w.MessageChannel = class {
  port1 = {}
  port2 = { postMessage: () => w.setTimeout(() => this.port1.onmessage(), 0) }
}
const signed = []
let resolveOld
let missing = true
w.mock = {
  from: () => ({ select: () => ({ in: async (_, [id]) => {
    if (id === 'old') return new Promise(resolve => { resolveOld = resolve })
    return { data: missing ? [] : [{ id, media_kind: 'video', storage_path: 'private/' + id }] }
  } }) }),
  storage: { from: () => ({ createSignedUrl: async path => {
    signed.push(path)
    return { data: { signedUrl: 'https://test.invalid/' + path + '?attempt=' + signed.length } }
  } }) },
}
w.HTMLMediaElement.prototype.pause = function () { this.stopped = true }
w.eval(source)
const { act, render, unmount } = w.fixture
const find = selector => w.document.querySelector(selector)
const fire = (node, type) => node.dispatchEvent(new w.Event(type))
const update = props => act(async () => render(props))
const events = []
const stage = (visit, id, overrides = {}) => ({
  content: { kind: 'media', media: { mediaId: id, title: 'Clip', mediaKind: 'video', storagePath: 'stale/path' } },
  standalone: { runId: 'run', visit, mediaAcknowledged: false,
    media: async event => { events.push([visit, event]); return true }, ...overrides },
})
const button = '.shared-scenario-runtime-media button'
await update(stage(1, 'old'))
assert.match(find('[role=status]').textContent, /Loading/)
await update(stage(2, 'new'))
await act(async () => resolveOld({ data: [{ id: 'old', storage_path: 'old', media_kind: 'video' }] }))
assert.deepEqual(signed, [])
assert.ok(find('[role=alert]'))
missing = false
await act(async () => find(button).click())
assert.deepEqual(signed, ['private/new'])
assert.ok(find(button).disabled)
await act(async () => fire(find('video'), 'error'))
assert.ok(find('[role=alert]'))
await act(async () => find(button).click())
assert.equal(signed.length, 2)
const player = find('video')
assert.match(player.src, /attempt=2$/)
Object.defineProperty(player, 'ended', { value: true })
await act(async () => fire(player, 'ended'))
assert.deepEqual(events, [])
await act(async () => fire(player, 'loadeddata'))
assert.equal(find(button).disabled, false)
await act(async () => fire(player, 'playing'))
await update({ ...stage(2, 'new'), paused: true })
assert.equal(player.stopped, true)
assert.equal(player.controls, false)
await act(async () => fire(player, 'ended'))
assert.deepEqual(events, [])
await update(stage(2, 'new'))
await act(async () => fire(player, 'ended'))
assert.deepEqual(events, [])
await act(async () => { fire(player, 'playing'); fire(player, 'ended'); fire(player, 'ended') })
assert.deepEqual(events, [[2, 'ended']])
await act(async () => fire(player, 'ended'))
assert.deepEqual(events, [[2, 'ended']])
await update(stage(3, 'new'))
await act(async () => fire(player, 'ended'))
assert.deepEqual(events, [[2, 'ended']])
const restored = { ...stage(3, 'new', { runId: 'restored', mediaEnded: true, mediaPosition: 4 }), learner: true, paused: true }
await update(restored)
const clip = find('video')
Object.defineProperty(clip, 'duration', { value: 10 })
Object.defineProperty(clip, 'ended', { value: true })
await act(async () => { fire(clip, 'loadedmetadata'); fire(clip, 'loadeddata') })
assert.equal(clip.currentTime, 4)
assert.ok(find(button).disabled)
await act(async () => find(button).click())
await update({ ...restored, paused: false })
await act(async () => fire(clip, 'ended'))
assert.deepEqual(events, [[2, 'ended']])
await update({ ...stage(4, 'new'), simulationRole: 'candidate' })
assert.equal(find('.shared-scenario-runtime-panel, video'), null)
assert.equal(signed.length, 4)
await update({ ...stage(4, 'new'), simulationRole: 'instructor' })
assert.ok(find('video'))
assert.equal(find(button), null)
await act(async () => unmount())
w.close()
console.log('Media: private lookup, stale requests, retry, decoding, pause, recovery, deduplication and role boundaries passed.')
