import type { SimulationProductId } from '../core/SimulationProductAdapter'
import { getInstructorAccount } from '../teaching/account/InstructorAccountService'
import { getStoredActiveOrganisationId, listOrganisationMemberships } from '../organisations/OrganisationService'
import { configurationRepository } from '../settings/ConfigurationRepository'
import { alarmConfiguration } from './alarms'
import { pinAlarms, type AlarmPin } from './alarmPin'

// One read at the boundary, never on a render, a slider change or a poll.
// The Settings repository checks the actor and scope; personal documents and
// drafts are intentionally excluded from session precedence.
export async function organisationAlarms<P extends SimulationProductId>(product: P): Promise<AlarmPin<P>> {
  try {
    const account = await getInstructorAccount()
    if (!account) return pinAlarms(product)
    const members = (await listOrganisationMemberships()).filter(row => row.membership.user_id === account.id)
    const active = getStoredActiveOrganisationId()
    const member = active ? members.find(row => row.organisation.id === active) : members[0]
    if (!member) return pinAlarms(product)
    const organisationId = member.organisation.id
    const repository = configurationRepository(alarmConfiguration, { kind: 'organisation', organisationId }, account.id)
    const publication = await repository.readPublished()
    if (!publication) return pinAlarms(product)
    const { moduleId, schemaVersion, scope, revision, state, values } = publication
    const published = { moduleId, schemaVersion, scope, revision, state, values }
    return pinAlarms(product, organisationId, published)
  } catch {
    // Includes a missing migration, unavailable storage or revoked membership.
    // Never use a stale cached organisation or a prior lesson as a fallback.
    return pinAlarms(product)
  }
}
