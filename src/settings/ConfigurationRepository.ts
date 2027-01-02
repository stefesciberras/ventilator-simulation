import { supabase } from '../session/supabase'
import { hasExactKeys } from '../configuration/resolve'
import type { ConfigurationModule, ConfigurationRepository, Draft, Published, PersistentScope } from '../configuration'

export type Publication<Id extends string, T extends object> = Published<Id, T, PersistentScope> & {
  createdAt: string
  restoredFrom: number | null
}

export type ConfigurationState<Id extends string, T extends object> = {
  draft: Draft<Id, T, PersistentScope> | null
  history: Publication<Id, T>[]
  canWrite: boolean
}

type Action = 'read' | 'save' | 'publish' | 'discard' | 'rollback'
type Options<T> = {
  expectedPublishedRevision: number
  expectedDraftRevision: number
  values?: T
  targetRevision?: number
}

function invalidResponse(): never {
  throw new Error('The saved configuration is invalid or belongs to a different scope. Nothing was loaded.')
}

function readState<Id extends string, T extends object>(
  module: ConfigurationModule<Id, T>, scope: PersistentScope, raw: unknown,
): ConfigurationState<Id, T> {
  const scopeId = scope.kind === 'organisation' ? scope.organisationId : scope.instructorId
  if (!hasExactKeys(raw, ['moduleId', 'schemaVersion', 'scopeKind', 'scopeId', 'canWrite', 'revisions']) ||
    raw.moduleId !== module.id || raw.schemaVersion !== module.schemaVersion ||
    raw.scopeKind !== scope.kind || raw.scopeId !== scopeId ||
    typeof raw.canWrite !== 'boolean' || !Array.isArray(raw.revisions)) invalidResponse()
  const state: ConfigurationState<Id, T> = { draft: null, history: [], canWrite: raw.canWrite }
  for (const row of raw.revisions) {
    if (!hasExactKeys(row, ['revision', 'state', 'values', 'baseRevision', 'createdAt', 'restoredFrom']) ||
      typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
      typeof row.baseRevision !== 'number' || !Number.isSafeInteger(row.baseRevision) || row.baseRevision < 0 ||
      typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt)) ||
      !module.valid(row.values)) invalidResponse()
    const snapshot = { moduleId: module.id, schemaVersion: module.schemaVersion, scope,
      revision: row.revision, values: row.values }
    if (row.state === 'draft') {
      if (!state.canWrite || state.draft || row.restoredFrom !== null) invalidResponse()
      state.draft = { ...snapshot, state: 'draft', baseRevision: row.baseRevision }
    } else if (row.state === 'published') {
      if (row.baseRevision !== row.revision - 1 ||
        (row.restoredFrom !== null && (typeof row.restoredFrom !== 'number' ||
          !Number.isSafeInteger(row.restoredFrom) || row.restoredFrom < 1 || row.restoredFrom >= row.revision))) invalidResponse()
      state.history.push({ ...snapshot, state: 'published', createdAt: row.createdAt, restoredFrom: row.restoredFrom })
    } else invalidResponse()
  }
  state.history.sort((a, b) => b.revision - a.revision)
  if (state.history.some((entry, index) => entry.revision !== state.history.length - index) ||
    (state.draft && state.draft.baseRevision !== state.history.length)) invalidResponse()
  return state
}

// One RPC returns the draft and history together so the editor never
// combines two reads across a concurrent publication.
export function configurationRepository<Id extends string, T extends object>(
  module: ConfigurationModule<Id, T>, scope: PersistentScope, actorId: string,
) {
  async function request(action: Action, options?: Options<T>) {
    if (action === 'save' && !module.valid(options?.values)) throw new Error('Check the configuration values.')
    const { data, error } = await supabase.rpc('edusim_configuration', {
      p_actor: actorId,
      p_kind: scope.kind,
      p_scope: scope.kind === 'organisation' ? scope.organisationId : scope.instructorId,
      p_module: module.id,
      p_schema: module.schemaVersion,
      p_action: action,
      p_expected_published: options?.expectedPublishedRevision ?? null,
      p_expected_draft: options?.expectedDraftRevision ?? null,
      p_values: options?.values ?? null,
      p_target: options?.targetRevision ?? null,
    })
    if (error) {
      if (error.code === 'PGRST202' || error.code === '42883')
        throw new Error('Configuration storage is not installed for this centre. Ask your administrator to apply the Settings migration.')
      if (module.id === 'display' && error.code === '22023' && error.message === 'Unsupported configuration request')
        throw new Error('Display storage is not installed. Ask your administrator to apply the Display migration.')
      if (error.code === '42501') throw new Error('Access denied. Check your account and organisation membership.')
      if (error.code === '40001') throw new Error('Another editor changed these settings. Reload to review their changes before saving.')
      throw new Error(error.message || 'Unable to reach configuration storage.')
    }
    return readState(module, scope, data)
  }

  const load = () => request('read')
  // Keep the repository contract usable by other sections. The page uses
  // the atomic response for both the editor and its revision history.
  const repository: ConfigurationRepository<Id, T, PersistentScope> = {
    module, scope, readPublished: async () => (await load()).history[0] ?? null,
    readDraft: async () => (await load()).draft, history: async () => (await load()).history,
    saveDraft: async input => (await request('save', input)).draft ?? invalidResponse(),
    publish: async input => (await request('publish', input)).history[0] ?? invalidResponse(),
    rollback: async input => (await request('rollback', { ...input, expectedDraftRevision: 0 })).history[0] ?? invalidResponse(),
  }
  return { ...repository, load, request }
}
