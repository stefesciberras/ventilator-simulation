import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { build } from 'esbuild'
import { testSettingsPage } from './settings-page-regression.mjs'

const { outputFiles } = await build({
  entryPoints: ['src/configuration/index.ts'], bundle: true, write: false, platform: 'node', format: 'esm',
})
const { alarmConfiguration, displayConfiguration } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const db = new PGlite()
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const [owner, admin, instructor, other, guest, centre, foreign] = [1, 2, 3, 4, 5, 6, 7].map(uuid)
const migration = name => readFile('supabase/migrations/' + name + '.sql', 'utf8')
try {
  // Synthetic users and JWT claims; only the relevant existing membership
  // tables, role helper functions and policies come from the repo migration.
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.jwt() returns jsonb language sql stable as
      $$select current_setting('request.jwt.claims', true)::jsonb$$;
    create function auth.uid() returns uuid language sql stable as
      $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid(), auth.jwt() to authenticated;
    create schema private;
    insert into auth.users select id, 'test@example.invalid' from unnest(array[
      '${owner}', '${admin}', '${instructor}', '${other}', '${guest}']::uuid[]) as id;
  `)
  const orgMigration = await migration('20261026_edusim_organisations')
  await db.exec(orgMigration.split('alter table public.edusim_profiles')[0])
  await db.exec(`
    insert into public.edusim_organisations (id, name, created_by)
      values ('${centre}', 'A', '${owner}'), ('${foreign}', 'B', '${other}');
    insert into public.edusim_organisation_members(organisation_id, user_id, email, role) values
      ('${centre}', '${admin}', 'a@test.invalid', 'admin'),
      ('${centre}', '${instructor}', 'i@test.invalid', 'instructor');
  `)
  await db.exec(await migration('20261229141429_organisation_configuration'))
  await db.exec(await migration('20270102120000_display_configuration'))
  const login = async (id, anonymous = false) => {
    await db.exec('reset role; set role authenticated')
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({
      sub: id, email: 'test@example.invalid', is_anonymous: anonymous,
    })])
  }
  const request = async (actor, action, options = {}) => {
    const { module = 'alarms', kind = 'organisation', scope = centre, published, draft, values, target } = options
    const { rows } = await db.query('select public.edusim_configuration($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as data',
      [actor, kind, scope, module, 1, action, published, draft, values ? JSON.stringify(values) : null, target])
    return rows[0].data
  }
  await login(owner)
  const display = { module: 'display', published: 0, draft: 0 }
  const screen = displayConfiguration.factory()
  screen.anaesth.instructor.bis = true
  screen.icu.candidate.temperature = true
  screen.mv.candidate.fourth = 'co2'
  for (const edit of [
    v => { v.anaesth.candidate.bis = 1 }, v => { v.icu.instructor.unknown = true },
    v => { delete v.icu.candidate }, v => { v.mv.instructor.third = null },
    v => { v.mv.candidate.fourth = 'volume' }, v => { v.mv.instructor.fourth = 'pressure' },
    v => { v.mv.candidate.third = ['volume'] }, v => { v.anaesth = null },
    v => { v.mv.instructor.bis = true }, v => { v.icu.slave = {} },
  ]) {
    const values = structuredClone(screen)
    edit(values)
    assert.equal(displayConfiguration.valid(values), false)
    await assert.rejects(request(owner, 'save', { ...display, values }), /Invalid display configuration/)
  }
  const draftScreen = await request(owner, 'save', { ...display, values: screen })
  await login(instructor)
  assert.deepEqual((await request(instructor, 'read', display)).revisions, [])
  await assert.rejects(request(instructor, 'save', { ...display, values: screen }), /read-only/)
  await login(other)
  await assert.rejects(request(other, 'read', display), /access denied/)
  await login(admin)
  const publishedScreen = await request(admin, 'publish', { ...display, draft: draftScreen.revisions[0].revision })
  assert.deepEqual(publishedScreen.revisions[0].values, screen)
  await assert.rejects(request(admin, 'save', { ...display, values: screen }), /Configuration changed/)
  await login(owner)
  const defaults = alarmConfiguration.factory()
  const changed = structuredClone(defaults)
  changed.mvPriorities.apnea = 3
  changed.monitorLimits.temperatureLow = 35.6
  const empty = { published: 0, draft: 0 }
  assert.deepEqual((await request(owner, 'read')).revisions, [])
  await assert.rejects(db.exec('select * from private.edusim_configuration_revisions'), /permission denied/)
  await assert.rejects(request(owner, 'read', { scope: foreign }), /access denied/)
  await assert.rejects(request(other, 'read'), /authentication required/)
  for (const edit of [
    v => { v.mvPriorities.apnea = 11 }, v => { v.monitorPriorities.vf = 1.5 },
    v => { v.mvLimits.peakPressure = 60 }, v => { v.monitorLimits.heartRateLow = 125 },
    v => { v.monitorLimits.temperatureHigh = 37.55 }, v => { v.mvLimits.apneaTime = 31 },
    v => { v.mvPriorities.oxygenFailure = 2 }, v => { v.monitorPriorities.bisLow = 2 },
    v => { delete v.mvLimits.co2Min }, v => { v.other = true }, v => { v.monitorLimits.spo2Low = '90' },
  ]) {
    const values = structuredClone(defaults)
    edit(values)
    assert.equal(alarmConfiguration.valid(values), false)
    await assert.rejects(request(owner, 'save', { ...empty, values }), /Invalid alarm configuration/)
  }
  const saved = await request(owner, 'save', { ...empty, values: changed })
  const draft = saved.revisions[0].revision
  assert.equal(saved.revisions[0].state, 'draft')
  await assert.rejects(request(owner, 'save', { ...empty, values: defaults }), /Configuration changed/)
  await login(instructor)
  const member = await request(instructor, 'read')
  assert.equal(member.canWrite, false)
  assert.deepEqual(member.revisions, [])
  await assert.rejects(request(instructor, 'publish', { ...empty, draft }), /read-only/)
  const personal = { kind: 'instructor', scope: instructor }
  const own = await request(instructor, 'save', { ...personal, ...empty, values: defaults })
  assert.equal(own.revisions[0].state, 'draft')
  await assert.rejects(request(instructor, 'read', { ...personal, scope: owner }), /access denied/)
  await login(admin)
  const published = await request(admin, 'publish', { ...empty, draft })
  assert.deepEqual(published.revisions[0].values, changed)
  assert.equal(published.revisions[0].state, 'published')
  assert.equal(published.revisions[0].revision, 1)
  await assert.rejects(request(admin, 'publish', { ...empty, draft }), /Configuration changed/)
  const next = await request(admin, 'save', { published: 1, draft: 0, values: defaults })
  const nextDraft = next.revisions.find(row => row.state === 'draft').revision
  assert.notEqual(draft, nextDraft)
  await assert.rejects(request(admin, 'publish', { published: 1, draft }), /Configuration changed/)
  await request(admin, 'publish', { published: 1, draft: nextDraft })
  const rollback = await request(admin, 'rollback', { published: 2, draft: 0, target: 1 })
  assert.deepEqual(rollback.revisions.map(row => row.revision), [3, 2, 1])
  assert.equal(rollback.revisions[0].restoredFrom, 1)
  assert.deepEqual(rollback.revisions[0].values, changed)
  assert.deepEqual(rollback.revisions[1].values, defaults)
  await assert.rejects(request(admin, 'rollback', { published: 2, draft: 0, target: 1 }), /Configuration changed/)
  await assert.rejects(request(admin, 'rollback', { published: 3, draft: 0, target: 3 }), /earlier revision/)
  await testSettingsPage({ login, db, owner, instructor, centre })
  await login(other)
  await assert.rejects(request(other, 'read'), /access denied/)
  assert.deepEqual((await request(other, 'read', { scope: foreign })).revisions, [])
  await login(guest, true)
  await assert.rejects(request(guest, 'read', { kind: 'instructor', scope: guest }), /authentication required/)
  await db.exec('reset role; set role anon')
  await assert.rejects(request(guest, 'read'), /permission denied/)
  await db.exec("reset role; delete from public.edusim_organisation_members where user_id = '" + admin + "'")
  await login(admin)
  await assert.rejects(request(admin, 'read'), /access denied/)
  console.log('Settings SQL: authenticated access, tenant isolation, validation, drafts, conflicts, publishing and rollback passed.')
} finally {
  await db.close()
}
