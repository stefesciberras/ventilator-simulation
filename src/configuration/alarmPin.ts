import type { SimulationProductId } from '../core/SimulationProductAdapter'
import type { SharedAlarmEvaluation } from '../alarms/useSharedAlarmController'
import { alarmConfiguration, type AlarmConfiguration } from './alarms'
import { validMonitorPin } from './monitorPin.mjs'
import { hasExactKeys, resolveConfiguration } from './resolve'

type Product = SimulationProductId
type Limits<P extends Product> = P extends 'mv' ? AlarmConfiguration['mvLimits'] : AlarmConfiguration['monitorLimits']
type Priorities<P extends Product> = P extends 'mv' ? AlarmConfiguration['mvPriorities'] : AlarmConfiguration['monitorPriorities']

// A session carries only its own product's settings, not the organisation,
// author, draft, history, credentials or other products' settings.
export type AlarmPin<P extends Product = Product> = {
  product: P
  schemaVersion: 1
  revision: number
  limits: Limits<P>
  priorities: Priorities<P>
}

export function pinAlarms<P extends Product>(product: P, organisationId?: string, published?: unknown): AlarmPin<P> {
  const { snapshot } = resolveConfiguration(alarmConfiguration, { organisationId }, { organisation: published })
  const { values, revision } = snapshot
  const mv = product === 'mv'
  return {
    product, schemaVersion: 1, revision,
    limits: (mv ? values.mvLimits : values.monitorLimits) as Limits<P>,
    priorities: (mv ? values.mvPriorities : values.monitorPriorities) as Priorities<P>,
  }
}

export function validPin<P extends Product>(product: P, value: unknown): value is AlarmPin<P> {
  if (product !== 'mv') return validMonitorPin(product, value)
  if (!hasExactKeys(value, ['product', 'schemaVersion', 'revision', 'limits', 'priorities']) ||
    value.product !== product || value.schemaVersion !== 1 || typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) || value.revision < 0) return false
  const factory = alarmConfiguration.factory()
  const configuration = { ...factory, mvLimits: value.limits, mvPriorities: value.priorities }
  if (!alarmConfiguration.valid(configuration)) return false
  return value.revision !== 0 || (Object.entries(factory.mvLimits).every(([key, n]) =>
    configuration.mvLimits[key as keyof typeof factory.mvLimits] === n) &&
    Object.entries(factory.mvPriorities).every(([key, n]) =>
      configuration.mvPriorities[key as keyof typeof factory.mvPriorities] === n))
}

export function validLimits<P extends Product>(product: P, limits: unknown): limits is Limits<P> {
  const factory = alarmConfiguration.factory()
  return alarmConfiguration.valid(product === 'mv'
    ? { ...factory, mvLimits: limits } : { ...factory, monitorLimits: limits })
}

// Only the banner rank is configurable. The alarm's activation, visibility,
// severity, sound and measurement highlight still come from the original evaluator.
export function applyBannerPriorities(alarms: SharedAlarmEvaluation[], pin: AlarmPin) {
  const ranks = pin.priorities as Record<string, number>
  return alarms.map(alarm => Object.hasOwn(ranks, alarm.key)
    ? { ...alarm, bannerPriority: ranks[alarm.key] } : alarm)
}
