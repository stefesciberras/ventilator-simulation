import type { OrganisationMemberRow } from '../organisations/OrganisationService'

// Modules own their schema and defaults. Neither the registry nor resolution
// requires a database, browser storage, or a running simulator.
export interface ConfigurationModule<Id extends string, Values extends object> {
  readonly id: Id
  readonly schemaVersion: number
  readonly factory: () => Values
  readonly valid: (value: unknown) => value is Values
}

export type OrganisationScope = { kind: 'organisation'; organisationId: string }
export type InstructorScope = { kind: 'instructor'; instructorId: string }
export type SessionScope = { kind: 'session'; sessionId: string }
export type PersistentScope = OrganisationScope | InstructorScope
export type ConfigurationScope = { kind: 'factory' } | PersistentScope | SessionScope

export interface Snapshot<Id extends string, Values extends object, Scope extends ConfigurationScope> {
  readonly moduleId: Id
  readonly schemaVersion: number
  readonly scope: Scope
  readonly revision: number
  readonly values: Values
}

export type Published<Id extends string, Values extends object, Scope extends PersistentScope> =
  Snapshot<Id, Values, Scope> & { readonly state: 'published' }
export type Draft<Id extends string, Values extends object, Scope extends PersistentScope> =
  Snapshot<Id, Values, Scope> & { readonly state: 'draft'; readonly baseRevision: number }

// Only a verified instructor account and membership from the current backend
// may be passed here. This is a policy helper, not a substitute for RLS.
export interface ConfigurationActor {
  readonly instructorId: string
  readonly membership?: Pick<OrganisationMemberRow, 'organisation_id' | 'user_id' | 'role'>
}

export function canManageConfiguration(actor: ConfigurationActor | null, scope: PersistentScope): boolean {
  if (!actor?.instructorId) return false
  if (scope.kind === 'instructor') return scope.instructorId === actor.instructorId
  const member = actor.membership
  return scope.kind === 'organisation' && !!scope.organisationId &&
    member?.organisation_id === scope.organisationId && member.user_id === actor.instructorId &&
    (member.role === 'owner' || member.role === 'admin')
}

// A future implementation binds this port to the authenticated backend and
// one module/scope. It must recheck membership and validate values on writes.
export interface ConfigurationRepository<Id extends string, Values extends object, Scope extends PersistentScope> {
  readonly module: ConfigurationModule<Id, Values>
  readonly scope: Scope
  readPublished(): Promise<Published<Id, Values, Scope> | null>
  readDraft(): Promise<Draft<Id, Values, Scope> | null>
  history(): Promise<readonly Published<Id, Values, Scope>[]>
  saveDraft(input: {
    values: Values
    expectedDraftRevision: number
    expectedPublishedRevision: number
  }): Promise<Draft<Id, Values, Scope>>
  publish(input: {
    expectedDraftRevision: number
    expectedPublishedRevision: number
  }): Promise<Published<Id, Values, Scope>>
  rollback(input: {
    targetRevision: number
    expectedPublishedRevision: number
  }): Promise<Published<Id, Values, Scope>>
}
