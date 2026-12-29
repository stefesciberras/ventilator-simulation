import type { ConfigurationModule, ConfigurationScope, InstructorScope, OrganisationScope, SessionScope, Snapshot } from './contracts'

export function hasExactKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return (prototype === Object.prototype || prototype === null) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

export type ConfigurationContext = {
  organisationId?: string
  instructorId?: string
  sessionId?: string
}

type Layers = { organisation?: unknown; instructor?: unknown; session?: unknown }
type EffectiveScope = OrganisationScope | InstructorScope | SessionScope
type Resolution<Id extends string, Values extends object> = {
  snapshot: Snapshot<Id, Values, ConfigurationScope>
  rejected: (keyof Layers)[]
}

// Untrusted storage records are checked against the selected identity, not
// allowed to select their own context. A draft can never become effective.
function matches(scope: unknown, kind: keyof Layers, context: ConfigurationContext): scope is EffectiveScope {
  const key = kind === 'organisation' ? 'organisationId' : kind === 'instructor' ? 'instructorId' : 'sessionId'
  const id = context[key]
  return typeof id === 'string' && id.trim().length > 0 &&
    hasExactKeys(scope, ['kind', key]) && scope.kind === kind && scope[key] === id
}

// Resolve complete snapshots only. No deep merges or live subscriptions.
// Callers can retain the result for a session, independent of future edits.
export function resolveConfiguration<Id extends string, Values extends object>(
  module: ConfigurationModule<Id, Values>,
  context: ConfigurationContext,
  layers: Layers = {},
): Resolution<Id, Values> {
  const values = module.factory()
  if (!module.valid(values)) throw new Error('Invalid factory configuration: ' + module.id)
  let snapshot: Snapshot<Id, Values, ConfigurationScope> = {
    moduleId: module.id, schemaVersion: module.schemaVersion, scope: { kind: 'factory' }, revision: 0, values,
  }
  const rejected: (keyof Layers)[] = []
  for (const kind of ['organisation', 'instructor', 'session'] as const) {
    const record = layers[kind]
    if (record == null) continue
    const keys = ['moduleId', 'schemaVersion', 'revision', 'scope', 'values']
    if (kind !== 'session') keys.push('state')
    if (!hasExactKeys(record, keys) || record.moduleId !== module.id ||
      record.schemaVersion !== module.schemaVersion || !matches(record.scope, kind, context) ||
      (kind !== 'session' && record.state !== 'published') ||
      typeof record.revision !== 'number' || !Number.isSafeInteger(record.revision) || record.revision < 1 ||
      !module.valid(record.values)) {
      rejected.push(kind)
      continue
    }
    snapshot = {
      moduleId: module.id, schemaVersion: module.schemaVersion, revision: record.revision,
      scope: structuredClone(record.scope), values: structuredClone(record.values),
    }
  }
  return { snapshot, rejected }
}
