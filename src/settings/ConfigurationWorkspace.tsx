import { useEffect, useMemo, useState, type ComponentType } from 'react'
import type { ConfigurationModule, PersistentScope } from '../configuration'
import { configurationRepository, type ConfigurationState } from './ConfigurationRepository'

type Props<Id extends string, T extends object> = {
  module: ConfigurationModule<Id, T>
  Editor: ComponentType<{ values: T; disabled: boolean; onChange: (values: T) => void }>
  actorId: string
  scope: PersistentScope
  canManage: boolean
  guards: Map<string, () => boolean>
  onChangeScope: (scope: string) => void
  scopeChoices: { id: string; label: string }[]
  historyView: boolean
  preview: number | null
  onPreview: (revision: number | null) => void
}

// JSONB may return the same document with a different key order.
function fingerprint(values: object) {
  return JSON.stringify(values, (_, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) return null
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
  })
}

export function ConfigurationWorkspace<Id extends string, T extends object>({
  module, Editor, scope, actorId, canManage, guards, onChangeScope, scopeChoices, historyView, preview, onPreview,
}: Props<Id, T>) {
  const repository = useMemo(() => configurationRepository(module, scope, actorId), [module, scope, actorId])
  const [state, setState] = useState<ConfigurationState<Id, T> | null>(null)
  const [values, setValues] = useState<T>(() => module.factory())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  const published = state?.history[0]
  const draft = state?.draft
  const baseline = draft?.values ?? published?.values ?? module.factory()
  const dirty = Boolean(state && fingerprint(values) !== fingerprint(baseline))
  const valid = module.valid(values)
  const editable = canManage && state?.canWrite === true
  const selected = state?.history.find(entry => entry.revision === preview)

  useEffect(() => {
    let current = true
    setState(null)
    setError('')
    setNotice('')
    void repository.load().then(next => {
      if (!current) return
      setState(next)
      setValues(next.draft?.values ?? next.history[0]?.values ?? module.factory())
    }).catch(cause => {
      if (current) setError(cause instanceof Error ? cause.message : 'Settings could not be loaded.')
    })
    return () => { current = false }
  }, [repository, reload, module])

  useEffect(() => {
    if (!dirty && !busy) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy])

  const mayLeave = () => !dirty || window.confirm('Discard unsaved edits? Saved drafts will be kept.')
  useEffect(() => {
    guards.set(module.id, () => !busy && mayLeave())
    return () => { guards.delete(module.id) }
  }, [guards, module, dirty, busy])
  const reset = () => {
    if (!window.confirm('Replace all three simulator configurations in this editor with factory defaults? Save and publish to keep the change.')) return
    setValues(module.factory())
    setError('')
    setNotice(fingerprint(module.factory()) === fingerprint(baseline)
      ? 'The saved values already match factory defaults.' : 'Factory values loaded into the editor.')
  }
  const save = async (action: 'save' | 'publish' | 'rollback' | 'discard', targetRevision?: number) => {
    if (busy || !editable || !state || selected || (action === 'save' ? !valid || !dirty : dirty)) return
    const prompt = action === 'publish' ? 'Publish this saved draft for the selected scope?'
      : action === 'rollback' ? 'Publish revision ' + targetRevision + ' as a new revision?'
      : action === 'discard' ? 'Delete the saved draft for this scope?' : ''
    if (prompt && !window.confirm(prompt)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await repository.request(action, {
        expectedPublishedRevision: published?.revision ?? 0,
        expectedDraftRevision: draft?.revision ?? 0,
        values: action === 'save' ? values : undefined,
        targetRevision,
      })
      setState(result)
      setValues(result.draft?.values ?? result.history[0]?.values ?? module.factory())
      setNotice(action === 'save' ? 'Draft saved.' : action === 'discard' ? 'Draft discarded.'
        : 'Published revision ' + result.history[0].revision + '.')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save settings.')
    } finally {
      setBusy(false)
    }
  }

  return <>
    <div className="settings-toolbar">
      <label>Scope
        <select value={scope.kind === 'organisation' ? scope.organisationId : 'personal'} disabled={busy}
          onChange={event => { if ([...guards.values()].every(allow => allow())) onChangeScope(event.target.value) }}>
          {scopeChoices.map(choice => <option value={choice.id} key={choice.id}>{choice.label}</option>)}
        </select>
      </label>
      <button type="button" disabled={busy} onClick={() => {
        if (!mayLeave()) return
        if (selected) onPreview(null)
        setReload(n => n + 1)
      }}>Reload</button>
    </div>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {!state && !error && <p role="status">Loading configuration…</p>}
    {state && <>
      <div className="settings-status">
        <strong>{selected ? 'Viewing revision ' + selected.revision : draft ? 'Saved draft' : published ? 'Published revision ' + published.revision : 'Factory defaults'}</strong>
        {!editable && <span>Read-only · Organisation owners and admins can edit these settings.</span>}
        {dirty && <span>Unsaved changes</span>}
        {selected && <button type="button" onClick={() => onPreview(null)}>Back to editor</button>}
        <p role="status">{busy ? 'Saving…' : notice}</p>
      </div>
      {historyView ? <section className="settings-history" aria-labelledby={module.id + "-history-title"}>
        <h3 id={module.id + "-history-title"}>{module.id === "alarms" ? "Alarm" : "Display"} revisions ({state.history.length})</h3>
        {!published && <p>No published revisions yet.</p>}
        {state.history.map(entry => <div key={entry.revision} className="settings-revision">
          <span>Revision {entry.revision}{entry === published ? ' · Current' : ''}
            {entry.restoredFrom !== null ? ' · Restored from ' + entry.restoredFrom : ''}
            <small>{new Date(entry.createdAt).toLocaleString()}</small>
          </span>
          <button type="button" disabled={busy} onClick={() => onPreview(entry.revision)}>View</button>
          {editable && entry !== published && <button type="button" disabled={busy || dirty || Boolean(draft)}
            onClick={() => void save('rollback', entry.revision)}>Roll back</button>}
        </div>)}
        {editable && (draft || dirty) && <p className="settings-note">Publish or discard the draft and clear unsaved edits before rolling back.</p>}
      </section> : editable && !selected && <div className="settings-actions">
        <button type="button" disabled={busy} onClick={reset}>Restore factory defaults</button>
        {draft && <button type="button" disabled={busy || dirty} onClick={() => void save('discard')}>Discard draft</button>}
        <button type="button" disabled={busy || !dirty || !valid} onClick={() => void save('save')}>Save draft</button>
        <button type="button" className="settings-primary" disabled={busy || dirty || !draft} onClick={() => void save('publish')}>Publish</button>
      </div>}
      {!historyView && !selected && !valid && <p role="alert" className="settings-error">{module.id === 'alarms' ? 'Check the highlighted limits and the order of each pair before saving.' : 'Check the selected displays and choose different waveforms.'}</p>}
      <div hidden={historyView}>
        <Editor values={selected?.values ?? values} disabled={!editable || busy || Boolean(selected)}
          onChange={next => { setNotice(''); setValues(next) }} />
      </div>
    </>}
  </>
}
