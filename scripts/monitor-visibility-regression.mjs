import assert from 'node:assert/strict'
import { monitor } from './fixtures/anaesth-monitor.mjs'

const names = ['bis', 'inv-bp', 'temp', 'capnography']
const off = names.map(() => false)
const on = names.map(() => true)
const show = async m => { for (const [i, name] of names.entries()) if (!m.displays()[i]) await m.toggleDisplay(name) }
const check = (m, expected) => assert.deepEqual(m.displays(), expected)
for (const module of ['ana', 'icu']) {
  const open = (stored, search = '', options) => monitor(undefined, options, stored, search, module)
  let m = await open()
  check(m, off)
  await show(m)
  check(m, on)
  const saved = await m.close()
  const key = Object.keys(saved).find(k => k.startsWith('loppjusim.local-monitor:'))
  const sample = JSON.parse(saved[key])
  assert.ok(Object.keys(sample).every(k => ['local', 'enabled', 'savedAt'].includes(k)))
  m = await open(saved)
  check(m, on)
  assert.equal(m.diagnostics().history.length, 0)
  await m.toggleDisplay('inv-bp')
  await m.toggleDisplay('capnography')
  const mixed = [true, false, true, false]
  check(m, mixed)
  m = await open(await m.close())
  check(m, mixed)
  await m.toggleDisplay('bis')
  await m.toggleDisplay('temp')
  m = await open(await m.close())
  check(m, off)
  await m.close()
  for (const value of ['{', JSON.stringify({ ...sample, savedAt: 0 }), JSON.stringify({ ...sample, enabled: 1 })]) {
    m = await open({ ...saved, [key]: value })
    check(m, off)
    await m.close()
  }
  m = await monitor(undefined, undefined, saved, '', module === 'ana' ? 'icu' : 'ana')
  check(m, off)
  await m.close()
  m = await open(saved)
  await m.reset()
  await m.wait(20)
  const reset = module === 'ana' ? [false, false, false, true] : on
  check(m, reset)
  m = await open(await m.close())
  check(m, reset)
  await m.close()
  console.log(module, 'all four, partial and hidden displays, malformed and expired data, product isolation and reset passed')

  for (const search of ['?scenario=case-1&mode=standalone', '?assignment=ABCD1234']) {
    m = await open({}, search)
    await show(m)
    await m.advance(70)
    const tab = await m.close()
    const assignment = search.startsWith('?assignment')
    m = await open(tab, assignment ? search : '', { runId: 'new-run' })
    check(m, on)
    await m.close()
    if (assignment) {
      for (const options of [{ learner: 'other' }, { assignmentId: 'other' }]) {
        m = await open(tab, search, options)
        check(m, off)
        await m.close()
      }
    }
  }
  console.log(module, 'rehearsal and assignment visibility, learner and assignment isolation passed')
}
