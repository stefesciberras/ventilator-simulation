import { useEffect, useMemo, useRef, useState } from 'react'
import { InstructorAccountDialog, useInstructorAccountAuth } from '../components/InstructorAccountAuth'
import { canManageConfiguration, configurationModules, type ConfigurationModuleId, type PersistentScope } from '../configuration'
import { getStoredActiveOrganisationId, listOrganisationMemberships, type OrganisationMembership } from '../organisations/OrganisationService'
import { MODULE_VERSIONS } from '../moduleVersions'
import { AlarmEditor } from './AlarmEditor'
import { DisplayEditor } from './DisplayEditor'
import { ConfigurationWorkspace } from './ConfigurationWorkspace'
import './settings.css'

// Navigation includes planned sections. Only registered modules get an editor or storage.
const sections = {
  general: 'General', alarms: 'Alarms', display: 'Display', network: 'Network',
  teaching: 'Teaching', simulation: 'Simulation', history: 'History',
} satisfies Record<ConfigurationModuleId, string> & Record<string, string>
type Section = keyof typeof sections

function SectionNavigation({ active, onSelect }: { active: Section; onSelect: (id: Section) => void }) {
  const [open, setOpen] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  return <div className="settings-sidebar" onKeyDown={event => {
    if (event.key === 'Escape' && open) {
      setOpen(false)
      toggle.current?.focus()
    }
  }}>
    <button ref={toggle} type="button" className="settings-menu" aria-expanded={open}
      aria-controls="settings-sections" onClick={() => setOpen(value => !value)}>
      Sections · {sections[active]}
    </button>
    <nav id="settings-sections" aria-label="Configuration sections">
      {(Object.keys(sections) as Section[]).map(id => <button key={id} type="button"
        aria-current={active === id ? 'true' : undefined}
        onClick={() => { setOpen(false); onSelect(id) }}>{sections[id]}</button>)}
    </nav>
  </div>
}

function SettingsAccount({ actorId }: { actorId: string }) {
  const [memberships, setMemberships] = useState<OrganisationMembership[] | null>(null)
  const [selected, setSelected] = useState('personal')
  const [section, setSection] = useState<Section>('alarms')
  const [module, setModule] = useState<ConfigurationModuleId>('alarms')
  const [displayVisited, setDisplayVisited] = useState(false)
  const guards = useRef(new Map<string, () => boolean>())
  const [revision, setRevision] = useState<number | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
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
  const show = (id: Section, snapshot: number | null = null) => {
    if (id === 'alarms' || id === 'display') setModule(id)
    if (id === 'display') setDisplayVisited(true)
    setSection(id)
    setRevision(snapshot)
    heading.current?.focus()
  }
  const workspaceVisible = section === 'alarms' || section === 'display' || section === 'history'
  return <div className="settings-layout">
    <SectionNavigation active={section} onSelect={show} />
    <section className="settings-content" aria-labelledby="settings-heading">
      <h2 id="settings-heading" tabIndex={-1} ref={heading}>{sections[section]}</h2>
      {!workspaceVisible && <p className="settings-note">No {sections[section].toLowerCase()} settings are available yet.</p>}
      {section === 'history' && <div className="settings-products" role="group" aria-label="History module">
        {(['alarms', 'display'] as const).map(id => <button key={id} type="button" aria-pressed={module === id}
          onClick={() => { setModule(id); setRevision(null); if (id === 'display') setDisplayVisited(true) }}>
          {sections[id]} history
        </button>)}
      </div>}
      {workspaceVisible && section !== 'history' && <p className="settings-note">
        New sessions use published organisation defaults. Changes during a session are temporary. Personal settings and drafts do not apply automatically.
      </p>}
      {/* Keep each visited editor mounted, including its unsaved values. */}
      <div hidden={!workspaceVisible || module !== 'alarms'}>
        <ConfigurationWorkspace key={selected} module={configurationModules.alarms} Editor={AlarmEditor}
          historyView={section === 'history' && module === 'alarms'} preview={module === 'alarms' ? revision : null}
          onPreview={value => show('alarms', value)} guards={guards.current}
          actorId={actorId} scope={scope} canManage={canManageConfiguration({ instructorId: actorId, membership }, scope)}
          scopeChoices={choices} onChangeScope={value => { setRevision(null); setSelected(value) }} />
      </div>
      {displayVisited && <div hidden={!workspaceVisible || module !== 'display'}>
        <ConfigurationWorkspace key={selected} module={configurationModules.display} Editor={DisplayEditor}
          historyView={section === 'history' && module === 'display'} preview={module === 'display' ? revision : null}
          onPreview={value => show('display', value)} guards={guards.current}
          actorId={actorId} scope={scope} canManage={canManageConfiguration({ instructorId: actorId, membership }, scope)}
          scopeChoices={choices} onChangeScope={value => { setRevision(null); setSelected(value) }} />
      </div>}
    </section>
  </div>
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
      {auth.checking ? <p role="status">Checking account…</p> : auth.account
        ? <SettingsAccount key={auth.account.id} actorId={auth.account.id} />
        : <p>{auth.error || 'Sign in with an instructor account to view configuration.'}</p>}
      <InstructorAccountDialog auth={auth} />
    </div>
  </main>
}
