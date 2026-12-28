import type { EdumonAlarmLimits } from '../edumon/alarmDefinitions'

export function validAlarmLimits(values: unknown): values is EdumonAlarmLimits
export function sameAlarmLimits(a: EdumonAlarmLimits, b: EdumonAlarmLimits): boolean
export function mergeAlarmLimits(base: EdumonAlarmLimits, instructor: EdumonAlarmLimits, candidate: EdumonAlarmLimits): EdumonAlarmLimits
