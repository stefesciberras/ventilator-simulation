import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import {createRoot} from 'react-dom/client'
    import {act} from 'react'
    import {SharedScenarioEditorFramework} from './src/scenario-builder/SharedScenarioEditorFramework'
    import {createRuntimeAwareVentilatorAuthoringAdapter} from './src/scenario-builder/modules/ventilator/runtimeModeAuthoringAdapter'
    import {createDefaultVentilatorScenario} from './src/scenario-builder/modules/ventilator/defaultScenario'
    import {createEdumonAuthoringAdapter} from './src/scenario-builder/modules/edumon/authoringAdapter'
    import {parseScenarioFile, serializeScenarioFile} from './src/teaching/scenario/scenarioFile'
    import {mediaIssue} from './src/scenario-builder/mediaAuthoring'
    window.fixture = {act, parseScenarioFile, serializeScenarioFile, mediaIssue,
      adapters: [createRuntimeAwareVentilatorAuthoringAdapter(createDefaultVentilatorScenario()),
        createEdumonAuthoringAdapter('anaesth', 'Anaesth'), createEdumonAuthoringAdapter('icu', 'ITU')],
      mount: adapter => {
        const root = createRoot(document.querySelector('#root'))
        root.render(<SharedScenarioEditorFramework adapter={adapter} />)
        return () => root.unmount()
      }}
  ` },
  bundle: true, write: false, format: 'iife', outdir: 'studio-test', jsx: 'automatic',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
  plugins: [{ name: 'local-only', setup(build) {
    build.onResolve({ filter: /\/session\/supabase$/ }, () => ({ path: 'supabase', namespace: 'stub' }))
    build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const supabase = window.mock; export const ensureAnonymousSession = () => { throw Error("Unexpected anonymous session") }' }))
  } }],
})
const source = bundle.outputFiles.find(file => file.path.endsWith('.js')).text
const environments = { mv: 'mechanical-ventilation', anaesth: 'anaesthesia', icu: 'itu' }

for (const product of Object.keys(environments)) {
  const { window: w } = new JSDOM('<div id="root"></div>', { url: 'https://studio.test', runScripts: 'outside-only' })
  w.IS_REACT_ACT_ENVIRONMENT = true
  w.MessageChannel = class {
    port1 = {}
    port2 = { postMessage: () => w.setTimeout(() => this.port1.onmessage(), 0) }
  }
  const user = { id: 'teacher', email: 'teacher@studio.test' }
  const owned = (title, environment, kind = 'image', owner = user.id) => {
    const id = w.crypto.randomUUID()
    const file_name = kind === 'image' ? 'image.png' : 'clip.mp4'
    return { id, title, instructor_id: owner, environments: [environment], media_kind: kind,
      storage_path: [owner, id, file_name].join('/'), file_name, size_bytes: 32, mime_type: kind === 'image' ? 'image/png' : 'video/mp4' }
  }
  const environment = environments[product]
  const image = owned('Shared image', 'all')
  const clip = owned('This product', environment, 'video')
  const rows = [image, clip, owned('Other product', environment === 'itu' ? 'anaesthesia' : 'itu'), owned('Other account', 'all', 'image', 'other')]
  const presets = []
  const signed = []
  let uploads = 0
  let pendingUpload
  let exported
  w.URL.createObjectURL = blob => { exported = blob; return 'blob:export' }
  w.URL.revokeObjectURL = () => {}
  w.HTMLAnchorElement.prototype.click = () => {}
  // Use the real upload, filtering, signing and repository code with only the network boundary replaced.
  w.mock = {
    auth: { getUser: async () => ({ data: { user } }), getSession: async () => ({ data: { session: {} } }) },
    from: table => {
      const data = table === 'case_media' ? rows : presets
      let result = [...data]
      let payload
      let insert = false
      return {
        select() { return this }, order() { return this },
        eq(key, value) { result = result.filter(row => row[key] === value); return this },
        overlaps(key, values) { result = result.filter(row => row[key].some(v => values.includes(v))); return this },
        insert(row) { payload = row; insert = true; return this },
        update(row) { payload = row; return this },
        async single() {
          if (insert) {
            const row = { id: w.crypto.randomUUID(), ...payload }
            data.push(row)
            return { data: row }
          }
          return { data: Object.assign(result[0], payload) }
        },
        then(done) { done({ data: result }) },
      }
    },
    storage: { from: bucket => {
      assert.equal(bucket, 'case-media')
      return {
        upload: async path => { assert.ok(path.startsWith('teacher/')); uploads++; if (pendingUpload) await pendingUpload; return {} },
        createSignedUrl: async path => {
          assert.ok(rows.some(row => row.storage_path === path && row.instructor_id === user.id))
          signed.push(path)
          return { data: { signedUrl: 'https://private.test/' + path + '?token=temporary' } }
        },
      }
    } },
  }
  w.eval(source)
  const { act, adapters, mount, mediaIssue, parseScenarioFile, serializeScenarioFile } = w.fixture
  const adapter = adapters.find(a => a.product === product)
  const find = css => w.document.querySelector(css)
  const button = name => [...w.document.querySelectorAll('button')].find(el => el.textContent.trim() === name)
  const click = async name => {
    const el = button(name)
    assert.ok(el && !el.disabled, 'Expected enabled button: ' + name)
    await act(async () => el.click())
  }
  const change = async (el, value) => act(async () => {
    el.value = value
    el.dispatchEvent(new w.Event('change', { bubbles: true }))
  })
  const file = async (el, value) => act(async () => {
    Object.defineProperty(el, 'files', { configurable: true, value: [value] })
    el.dispatchEvent(new w.Event('change', { bubbles: true }))
  })
  let unmount
  await act(async () => { unmount = mount({ ...adapter, loadEdusimActionChoices: undefined }) })
  await click('+ Add')
  await act(async () => find('.shared-scenario-stage-list > button').click())
  await change(find('.shared-scenario-stage-toolbar select'), 'media')
  assert.match(find('.studio-media-warning').textContent, /choose a media/)
  await click('Choose from library')
  assert.equal(w.document.querySelectorAll('.studio-media-grid button').length, 2)
  assert.ok(find('.studio-media-thumbnail img').src.includes('token=temporary'))
  assert.ok(find('.studio-media-thumbnail video').muted)
  assert.deepEqual(signed, [image.storage_path, clip.storage_path])
  await act(async () => find('.studio-media-grid button:nth-child(2)').click())
  await click('Preview')
  assert.ok(find('.studio-media-preview video').controls)
  const path = find('.shared-scenario-trigger-editor select')
  await change(path, 'media-ended')
  await click('Save scenario')
  const saved = () => adapter.toDocument('saved', JSON.parse(JSON.stringify(presets[0].scenario)), { execution: true })
  assert.equal(saved().stages[0].media.mediaId, clip.id)
  assert.equal(saved().branches[0].trigger.type, 'media-ended')
  await click('Replace from library')
  await act(async () => find('.studio-media-grid button').click())
  assert.ok(path.querySelector('[value=media-ended]').disabled)
  assert.match(find('.studio-media-warning').textContent, /Video finished/)
  await click('Save changes')
  assert.equal(saved().stages[0].media.mediaId, clip.id)
  await change(path, 'media-acknowledged')
  await click('Preview')
  assert.ok(find('.studio-media-preview img').src.includes(image.id))
  await click('Remove from stage')
  assert.equal(rows.length, 4)
  assert.ok(path.querySelector('[value=media-acknowledged]').disabled)
  const upload = find('.studio-media-stage input[type=file]')
  await file(upload, new w.File(['text'], 'invalid.txt', { type: 'text/plain' }))
  assert.equal(uploads, 0)
  assert.match(find('.studio-media-stage [role=alert]').textContent, /JPEG/)
  const oversized = new w.File(['image'], 'large.png', { type: 'image/png' })
  Object.defineProperty(oversized, 'size', { value: 25 * 1024 * 1024 + 1 })
  await file(upload, oversized)
  assert.equal(uploads, 0)
  assert.match(find('.studio-media-stage [role=alert]').textContent, /25 MB/)
  await file(upload, new w.File(['image'], 'test.png', { type: 'image/png' }))
  assert.equal(uploads, 1)
  const uploaded = rows.at(-1)
  assert.deepEqual([...uploaded.environments], [environment])
  await click('Save changes')
  const expected = { mediaId: uploaded.id, title: uploaded.title, storagePath: uploaded.storage_path,
    mediaKind: 'image', mimeType: 'image/png' }
  assert.deepEqual(JSON.parse(JSON.stringify(saved().stages[0].media)), expected)
  assert.ok(!JSON.stringify(presets).includes('temporary'))
  assert.ok(!JSON.stringify(w.localStorage).includes('temporary'))
  await click('Export')
  const fileText = await new Promise(resolve => {
    const reader = new w.FileReader()
    reader.onload = () => resolve(reader.result)
    reader.readAsText(exported)
  })
  assert.ok(!fileText.includes('temporary'))
  const doc = parseScenarioFile(fileText, product)
  assert.deepEqual(JSON.parse(JSON.stringify(doc.stages[0].media)), expected)
  assert.equal(doc.branches[0].trigger.type, 'media-acknowledged')
  await click('New')
  await file(find('input[accept*="application/json"]'), { text: async () => fileText })
  await click('Preview')
  assert.ok(find('.studio-media-preview img').src.includes(uploaded.id))
  await click('Save scenario')
  assert.equal(presets[1].name, doc.name)
  const roundtrip = adapter.toDocument(doc.name, presets[1].scenario, { execution: true })
  assert.deepEqual(JSON.parse(JSON.stringify(roundtrip.stages[0].media)), expected)
  assert.equal(roundtrip.branches[0].trigger.type, 'media-acknowledged')
  await act(async () => find('.shared-scenario-library-list > button').click())
  assert.equal(w.document.querySelectorAll(".shared-scenario-path-card").length, 1, "Reopening must not add an extra manual route")
  assert.equal(find(".shared-scenario-trigger-editor select").value, "media-acknowledged")
  await click('Save changes')
  assert.equal(adapter.toDocument(doc.name, presets[0].scenario, { execution: true }).branches.length, 1)
  for (const storagePath of ['data:image/png;base64,AA==', 'https://example.test/legacy.png']) {
    doc.stages[0].media = { ...expected, storagePath, mediaId: undefined }
    assert.equal(mediaIssue(doc), null)
    const legacy = parseScenarioFile(serializeScenarioFile(doc), product)
    const loaded = adapter.toDocument(doc.name, adapter.fromDocument(legacy), { execution: true })
    assert.equal(loaded.stages[0].media.storagePath, storagePath)
  }
  doc.stages[0].media.storagePath = 'https://private.test/clip?token=temporary'
  assert.match(mediaIssue(doc), /temporary URL/)
  await click('Preview')
  await act(async () => find('.studio-media-preview img').dispatchEvent(new w.Event('error')))
  assert.match(find('.studio-media-stage [role=alert]').textContent, /Preview unavailable/)
  await click('Retry')
  assert.ok(find('.studio-media-preview img').src.includes(uploaded.id))
  let release
  pendingUpload = new Promise(resolve => { release = resolve })
  await file(find('.studio-media-stage input[type=file]'), new w.File(['video'], 'late.mp4', { type: 'video/mp4' }))
  await act(async () => find('.shared-scenario-stage-list > button:nth-of-type(2)').click())
  await act(async () => release())
  assert.equal(find('.studio-media-stage'), null)
  rows.splice(rows.indexOf(uploaded), 1)
  await act(async () => find('.shared-scenario-stage-list > button').click())
  assert.match(find('.studio-media-stage [role=alert]').textContent, /not available/)
  assert.ok(button('Preview').disabled)
  assert.equal(find('.studio-media-details input').value, uploaded.title)
  await act(async () => unmount())
  w.close()
  console.log(product + ': media selection, product scope, upload, preview, replacement, removal, validation and roundtrip passed')
}
