import { useEffect, useMemo, useState } from 'react'
import { InstructorAccountDialog, useInstructorAccountAuth } from '../components/InstructorAccountAuth'
import { canManageConfiguration, configurationModules, type ConfigurationModuleId, type PersistentScope } from '../configuration'
import { getStoredActiveOrganisationId, listOrganisationMemberships, type OrganisationMembership } from '../organisations/OrganisationService'
import { MODULE_VERSIONS } from '../moduleVersions'
import { AlarmEditor } from './AlarmEditor'
import { ConfigurationWorkspace } from './ConfigurationWorkspace'
import './settings.css'

const sections = {
  alarms: { title: 'Alarms', module: configurationModules.alarms, Editor: AlarmEditor },
} satisfies Record<ConfigurationModuleId, { title: string; module: unknown; Editor: unknown }>

function SettingsAccount({ actorId }: { actorId: string }) {
  const [memberships, setMemberships] = useState<OrganisationMembership[] | null>(null)
  const [selected, setSelected] = useState('personal')
  const [section, setSection] = useState<ConfigurationModuleId>('alarms')
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void listOrganisationMemberships().then(rows => {
      if (!current) return
      const mine = rows.filter(row => row.membership.user_id === actorId)
      setMemberships(mine)
      setSelected((mine.find(row => row.organisation.id === getStoredActiveOrganisationId()) ?? mine[0])?.organisation.id ?? 'personal')
    }).catch(() => {
      if (current) setError('Unable to verify your organisation memberships. Reload or sign in again.')
    })
    return () => { current = false }
  }, [actorId])
  const membership = memberships?.find(item => item.organisation.id === selected)?.membership
  const scope = useMemo<PersistentScope>(() => membership
    ? { kind: 'organisation', organisationId: membership.organisation_id }
    : { kind: 'instructor', instructorId: actorId }, [actorId, membership])
  if (error) return <p role="alert" className="settings-error">{error}</p>
  if (!memberships) return <p role="status">Checking membership…</p>
  const choices = [
    ...memberships.map(row => ({ id: row.organisation.id, label: row.organisation.name + ' · ' + row.membership.role })),
    { id: 'personal', label: 'Personal settings' },
  ]
  const ids = Object.keys(sections) as ConfigurationModuleId[]
  const active = sections[section]
  return <>
    <h2>{active.title}</h2>
    <ConfigurationWorkspace key={section + ':' + selected} module={active.module} Editor={active.Editor}
      navigation={canNavigate => ids.length > 1 && <nav aria-label="Configuration sections">
        {ids.map(id => <button key={id} type="button" aria-pressed={section === id}
          onClick={() => { if (id !== section && canNavigate()) setSection(id) }}>{sections[id].title}</button>)}
      </nav>}
      actorId={actorId} scope={scope} canManage={canManageConfiguration({ instructorId: actorId, membership }, scope)}
      scopeChoices={choices} onChangeScope={setSelected} />
  </>
}

export function SettingsPage() {
  const auth = useInstructorAccountAuth()
  return <main className="settings-page">
    <div className="settings-shell">
      <header className="settings-header">
        <a href="/">← Dashboard</a>
        <button type="button" disabled={auth.checking} onClick={() => auth.setOpen(true)}>
          {auth.account ? 'Instructor account' : 'Instructor sign in'}
        </button>
      </header>
      <h1>Configuration <small>v{MODULE_VERSIONS.settings}</small></h1>
      <p className="settings-note">New sessions use published organisation defaults. Changes during a session are temporary. Personal settings and drafts do not apply automatically.</p>
      {auth.checking ? <p role="status">Checking account…</p> : auth.account
        ? <SettingsAccount key={auth.account.id} actorId={auth.account.id} />
        : <p>{auth.error || 'Sign in with an instructor account to view configuration.'}</p>}
      <InstructorAccountDialog auth={auth} />
    </div>
  </main>
}
