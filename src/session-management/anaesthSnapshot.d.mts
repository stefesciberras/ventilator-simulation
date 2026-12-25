import type { MonitorPatientState } from '../edumon/types'
import type { EdumonSimulationSpeed } from '../edumon/EdumonTopBar'

export interface AnaesthSnapshot {
  patient: MonitorPatientState
  paused: boolean
  speed: EdumonSimulationSpeed
  transition: number
}
export function validSnapshot(value: unknown): value is AnaesthSnapshot

export type CandidateSetting = { setting: 'fio2' | 'peep'; value: number }
export function validSetting(value: unknown): value is CandidateSetting
export function settingValue(snapshot: Pick<AnaesthSnapshot, 'patient'>, setting: CandidateSetting['setting']): number
export function withSetting(snapshot: AnaesthSnapshot, change: CandidateSetting): AnaesthSnapshot
