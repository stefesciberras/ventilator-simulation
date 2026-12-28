import type catalogue from './alarmLimitPairs.json'
import type { SharedAlarmLimitPairDefinition } from '../alarms/SharedAlarmLimits'

type Limits<Prefix extends string> = Record<`${Prefix}Low` | `${Prefix}High`, number>
export type EdumonAlarmLimits = Limits<keyof typeof catalogue>

export function createAlarmLimitSet<K extends string>(pairs: Record<K, (typeof catalogue)[keyof typeof catalogue]>): {
  definitions: SharedAlarmLimitPairDefinition<Limits<K>>[]
  defaults: Limits<K>
  restore(saved: unknown): Limits<K>
  valid(values: unknown): values is Limits<K>
  same(a: Limits<K>, b: Limits<K>): boolean
  merge(base: Limits<K>, instructor: Limits<K>, candidate: Limits<K>): Limits<K>
}
export const edumonAlarmLimits: ReturnType<typeof createAlarmLimitSet<keyof typeof catalogue>>
