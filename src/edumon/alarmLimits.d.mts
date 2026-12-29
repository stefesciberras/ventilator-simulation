import type config from '../alarms/alarmConfig.json'
import type { SharedAlarmLimitPairDefinition } from '../alarms/SharedAlarmLimits'

type Catalogue = typeof config.monitorLimits
type Limits<Prefix extends string> = Record<`${Prefix}Low` | `${Prefix}High`, number>
export type EdumonAlarmLimits = Limits<keyof Catalogue>

type LegacyPrefix = { [K in keyof Catalogue]: 'legacy' extends keyof Catalogue[K] ? K : never }[keyof Catalogue]
export type LegacyAlarmLimits = Limits<LegacyPrefix>

type Pair = Omit<SharedAlarmLimitPairDefinition<object>, 'lowKey' | 'highKey'> & {
  defaultLow: number
  defaultHigh: number
  legacy?: boolean
}

export function createAlarmLimitSet<K extends string>(pairs: Record<K, Pair>): {
  definitions: SharedAlarmLimitPairDefinition<Limits<K>>[]
  defaults: Limits<K>
  restore(saved: unknown): Limits<K>
  valid(values: unknown): values is Limits<K>
  same(a: Limits<K>, b: Limits<K>): boolean
  merge(base: Limits<K>, instructor: Limits<K>, candidate: Limits<K>, accepted?: Limits<K>): Limits<K>
}
export const edumonAlarmLimits: ReturnType<typeof createAlarmLimitSet<keyof Catalogue>>
export const legacyAlarmLimits: ReturnType<typeof createAlarmLimitSet<LegacyPrefix>>

export function matchingAdjustments<T extends { key: keyof EdumonAlarmLimits; from: number; to: number }>(
  completed: T[], values: EdumonAlarmLimits): T[]
