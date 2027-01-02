import type { SimulationProductId as Product } from '../core/SimulationProductAdapter'
import { getInstructorAccount } from '../teaching/account/InstructorAccountService'
import { getStoredActiveOrganisationId, listOrganisationMemberships } from '../organisations/OrganisationService'
import { configurationRepository } from '../settings/ConfigurationRepository'
import { alarmConfiguration } from './alarms'
import { pinAlarms } from './alarmPin'
import { displayConfiguration, type DisplayPin } from './display'

async function organisation() {
  const account = await getInstructorAccount()
  if (!account) return
  const members = (await listOrganisationMemberships()).filter(row => row.membership.user_id === account.id)
  const active = getStoredActiveOrganisationId()
  const member = active ? members.find(row => row.organisation.id === active) : members[0]
  if (!member) return
  const scope = { kind: 'organisation' as const, organisationId: member.organisation.id }
  return { scope, actor: account.id }
}

type Organisation = Awaited<ReturnType<typeof organisation>>

async function alarms<P extends Product>(product: P, source: Organisation) {
  if (!source) return pinAlarms(product)
  const { scope, actor } = source
  const publication = await configurationRepository(alarmConfiguration, scope, actor).readPublished()
  if (!publication) return pinAlarms(product)
  const { moduleId, schemaVersion, revision, state, values } = publication
  return pinAlarms(product, scope.organisationId, { moduleId, schemaVersion, scope, revision, state, values })
}

async function display<P extends Product>(product: P, source: Organisation): Promise<DisplayPin<P> | undefined> {
  if (!source) return
  const publication = await configurationRepository(displayConfiguration, source.scope, source.actor).readPublished()
  if (!publication) return
  return { product, schemaVersion: 1, revision: publication.revision, profiles: publication.values[product] }
}

// Both modules use the same verified organisation. A missing Display migration
// must not discard a published alarm revision, or vice versa.
export async function organisationDefaults<P extends Product>(product: P) {
  const source = await organisation().catch(() => undefined)
  const [alarmDefaults, displayDefaults] = await Promise.all([
    alarms(product, source).catch(() => pinAlarms(product)),
    display(product, source).catch(() => undefined),
  ])
  return { alarmDefaults, displayDefaults }
}

export async function organisationAlarms<P extends Product>(product: P) {
  return organisation().then(source => alarms(product, source)).catch(() => pinAlarms(product))
}

export async function organisationDisplay<P extends Product>(product: P) {
  return organisation().then(source => display(product, source)).catch(() => undefined)
}
