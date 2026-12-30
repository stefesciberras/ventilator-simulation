import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { build } from 'esbuild'

// Only replace the transport. The real account hook, membership service,
// configuration repository and editor run against the local SQL fixture.
export async function testSettingsPage({ login, db, owner, instructor, centre }) {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      import { createElement, act } from 'react'
      import { createRoot } from 'react-dom/client'
      import { SettingsPage } from './src/settings/SettingsPage.tsx'
      import { useSessionAlarms } from './src/configuration/useSessionAlarms.ts'
      import { organisationAlarms } from './src/configuration/organisationAlarms.ts'
      import { applyBannerPriorities } from './src/configuration/alarmPin.ts'
      import { selectDisplayedAlarmKey } from './src/alarms/alarmDisplayPriority.ts'
      function Lesson({ product, mode }) {
        window.alarms = useSessionAlarms(product, mode)
        return null
      }
      const root = createRoot(document.querySelector('#root'))
      Object.assign(window, { act, organisationAlarms, applyBannerPriorities, selectDisplayedAlarmKey,
        lesson: (product, mode, key) => root.render(createElement(Lesson, { product, mode, key })), mount: () => root.render(createElement(SettingsPage)), unmount: () => root.unmount() })
    ` },
    format: 'iife', jsx: 'automatic', platform: 'browser', bundle: true, write: false,
    loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
    plugins: [{ name: 'local-supabase', setup(b) {
      b.onResolve({ filter: /\/session\/supabase$/ }, () => ({ path: 'client', namespace: 'stub' }))
      b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const supabase = window.testClient' }))
    } }],
  })
  for (const id of [instructor, owner]) {
    await login(id)
    const dom = new JSDOM('<div id="root"></div>', {
      url: 'https://test.invalid/settings', runScripts: 'outside-only', pretendToBeVisual: true,
    })
    const { window: w } = dom
    const user = { id, email: 'test@example.invalid' }
    w.IS_REACT_ACT_ENVIRONMENT = true
    w.structuredClone = value => w.JSON.parse(JSON.stringify(value))
    w.confirm = () => true
    w.MessageChannel = class {
      port1 = {}
      port2 = { postMessage: () => queueMicrotask(() => this.port1.onmessage()) }
    }
    const pending = new Set()
    const query = (...args) => {
      const task = db.query(...args)
      pending.add(task)
      return task.finally(() => pending.delete(task))
    }
    w.testClient = {
      auth: {
        getSession: async () => ({ data: { session: { user } } }),
        getUser: async () => ({ data: { user } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      from: table => ({ select: () => ({
        order: async () => ({ data: (await query('select * from public.' + table)).rows }),
        eq: async (_, uid) => ({ data: (await query('select * from public.' + table + ' where user_id = $1', [uid])).rows }),
      }) }),
      rpc: async (name, args) => {
        assert.equal(name, 'edusim_configuration')
        const { p_actor, p_kind, p_scope, p_module, p_schema, p_action,
          p_expected_published, p_expected_draft, p_values, p_target } = args
        const { rows } = await query('select public.edusim_configuration($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as data',
          [p_actor, p_kind, p_scope, p_module, p_schema, p_action, p_expected_published, p_expected_draft,
            p_values ? JSON.stringify(p_values) : null, p_target])
        return { data: w.JSON.parse(JSON.stringify(rows[0].data)) }
      },
    }
    w.eval(bundle.outputFiles[0].text)
    const find = selector => w.document.querySelector(selector)
    const button = label => [...w.document.querySelectorAll('button')].find(item => item.textContent === label)
    const act = async fn => {
      await w.act(async () => fn())
      for (let i = 0; i < 5; i++) {
        await w.act(async () => { await new Promise(resolve => setImmediate(resolve)); await Promise.all(pending) })
        if (!pending.size && !find("[role=status]")?.textContent.endsWith("…") && find("fieldset")) break
      }
    }
    const click = label => act(() => button(label).click())
    const change = (element, value) => act(() => {
      const input = element.tagName === 'INPUT'
      if (input) Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value').set.call(element, value)
      else element.value = value
      element.dispatchEvent(new w.Event(input ? 'input' : 'change', { bubbles: true }))
    })
    const limit = () => find('[aria-label="Heart rate low"]')
    const scope = () => find('.settings-toolbar select')
    const priority = () => find('[aria-label="APNOEA priority"]')
    try {
      const pin = await w.organisationAlarms('mv')
      assert.equal(pin.revision, 3)
      assert.equal(pin.priorities.apnea, 3)
      assert.equal((await w.organisationAlarms('icu')).limits.temperatureLow, 35.6)
      const ranked = w.applyBannerPriorities([
        { key: 'apnea', priority: 'critical', active: true, bannerPriority: 9 },
        { key: 'spo2Low', priority: 'warning', active: true, bannerPriority: 5 },
      ], pin)
      assert.equal(w.selectDisplayedAlarmKey(ranked, {}, new Set(['apnea', 'spo2Low'])), 'spo2Low')
      assert.equal(ranked[0].priority, 'critical')
      await act(w.mount)
      assert.equal(find('h1').textContent, 'Configuration v0.5.0.1')
      assert.ok(find("fieldset"), w.document.body.textContent)
      assert.equal(scope().value, centre)
      if (id === instructor) {
        assert.equal(find('fieldset').disabled, true)
        assert.equal(button('Publish'), undefined)
        await change(scope(), 'personal')
        assert.equal(find('fieldset').disabled, false)
        assert.equal(find('.settings-status strong').textContent, 'Saved draft')
        await click('Restore factory defaults')
        assert.equal(button('Save draft').disabled, true)
        await click('Discard draft')
        assert.equal(find('.settings-status strong').textContent, 'Factory defaults')
      } else {
        await change(limit(), '125')
        assert.equal(button('Save draft').disabled, true)
        assert.ok(find('[role="alert"]'))
        await change(limit(), '55')
        await click('ICU')
        assert.equal(limit().value, '55')
        await click('MV')
        assert.equal(priority().options.length, 10)
        await change(priority(), '7')
        w.confirm = () => false
        await change(scope(), 'personal')
      assert.ok(find("fieldset"), w.document.body.textContent)
        assert.equal(scope().value, centre)
        w.confirm = () => true
        await click('Save draft')
        assert.equal(button('Publish').disabled, false)
        await click('Publish')
        assert.equal(find('.settings-status strong').textContent, 'Published revision 4')
        await click('Restore factory defaults')
        assert.equal(priority().value, '9')
        assert.equal(button('Publish').disabled, true)
        await click('Reload')
        await click('MV')
        assert.equal(priority().value, '7')
        await click('Roll back')
        assert.equal(priority().value, '3')
        assert.equal(find('.settings-status strong').textContent, 'Published revision 5')
        await testLessons({ w, act, pin, centre })
      }
    } finally {
      await act(w.unmount)
      w.close()
    }
  }
  console.log('Settings page: read-only access, personal drafts, three products, validation, publishing, reset and rollback passed.')
}

// Use separate React mounts and a real pagehide checkpoint, not a local
// preference. The transport is backed by the same SQL fixture as the editor.
async function testLessons({ w, act, pin, centre }) {
  let key = 0
  let navigation = 'navigate'
  w.performance.getEntriesByType = () => [{ type: navigation }]
  const mount = async (product, mode = 'local') => {
    await act(() => w.lesson(product, mode, ++key))
    for (let i = 0; i < 3; i++) await act(() => {})
  }
  const hide = () => w.dispatchEvent(new w.Event('pagehide'))
  const edit = (field, n) => act(() => w.alarms.setLimits(current => w.JSON.parse(JSON.stringify({ ...current, [field]: n }))))
  for (const product of ['anaesth', 'icu', 'mv']) {
    const field = product === 'mv' ? 'apneaTime' : 'heartRateLow'
    const temp = product === 'mv' ? 45 : 55
    const defaults = await w.organisationAlarms(product)
    navigation = 'navigate'
    await mount(product)
    assert.equal(w.alarms.pin.revision, 5)
    await edit(field, temp)
    hide()
    navigation = 'reload'
    await mount(product)
    assert.equal(w.alarms.limits[field], temp)
    assert.equal(w.alarms.pin.revision, 5)
    await act(() => w.alarms.reset())
    assert.equal(w.alarms.limits[field], defaults.limits[field])
    await edit(field, temp)
    hide()
    navigation = 'navigate'
    await mount(product)
    assert.equal(w.alarms.limits[field], defaults.limits[field])
    await act(() => w.alarms.enter('teaching:one:candidate', defaults))
    await edit(field, temp)
    hide()
    navigation = 'reload'
    await mount(product)
    await act(() => w.alarms.enter('teaching:one:candidate', defaults))
    assert.equal(w.alarms.limits[field], temp)
    await act(() => w.alarms.enter('teaching:one:candidate', defaults))
    assert.equal(w.alarms.limits[field], temp)
    await act(() => w.alarms.leave())
    assert.equal(w.alarms.limits[field], defaults.limits[field])
    await act(() => w.alarms.enter('teaching:two:instructor', defaults))
    assert.equal(w.alarms.limits[field], defaults.limits[field])
    await edit(field, temp)
    hide()
    await mount(product)
    await act(() => w.alarms.enter('teaching:two:candidate', defaults))
    assert.equal(w.alarms.limits[field], defaults.limits[field])
    await mount(product, 'assignment')
    await act(() => w.alarms.enter('remote:first:learner', defaults))
    await edit(field, temp)
    hide()
    await mount(product, 'assignment')
    await act(() => w.alarms.enter('remote:first:learner', defaults))
    assert.equal(w.alarms.limits[field], temp)
    hide()
    await mount(product, 'assignment')
    await act(() => w.alarms.enter('remote:second:learner', defaults))
    assert.equal(w.alarms.limits[field], defaults.limits[field])
    await edit(field, temp)
    hide()
    await mount(product, 'assignment')
    await act(() => w.alarms.enter('remote:second:other', defaults))
    assert.equal(w.alarms.limits[field], defaults.limits[field])
  }
  await mount('mv')
  await act(() => w.alarms.enter('teaching:shared:instructor', pin, w.JSON.parse(JSON.stringify({ ...pin.limits, apneaTime: 50 }))))
  assert.equal(w.alarms.limits.apneaTime, 50)
  assert.equal(w.alarms.pin.revision, 3)
  await act(() => w.alarms.reset())
  assert.equal(w.alarms.limits.apneaTime, pin.limits.apneaTime)
  await act(() => w.alarms.leave())
  assert.equal(w.alarms.pin.revision, 5)
  w.localStorage.setItem('lopjusim.active-organisation-id', 'not-a-member')
  assert.equal((await w.organisationAlarms('mv')).revision, 0)
  w.localStorage.setItem('lopjusim.active-organisation-id', centre)
  const rpc = w.testClient.rpc
  w.testClient.rpc = async () => ({ error: { code: 'PGRST202' } })
  assert.equal((await w.organisationAlarms('mv')).revision, 0)
  w.testClient.rpc = rpc
  console.log('Session alarms: all products, fresh runs, refresh, reset, role/learner isolation and fallback passed.')
}
