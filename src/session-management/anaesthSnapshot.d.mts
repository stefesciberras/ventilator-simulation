import type { MonitorPatientState } from '../edumon/types'
import type { EdumonSimulationSpeed } from '../edumon/EdumonTopBar'

export interface AnaesthSnapshot {
  patient: MonitorPatientState
  paused: boolean
  speed: EdumonSimulationSpeed
  transition: number
}
export function validSnapshot(value: unknown): value is AnaesthSnapshot

import type { EdumonVentilatorMode, VentilatorSettingKey } from '../edumon/EdumonVentilatorControl'
export type CandidateSetting = { setting: 'mode'; value: EdumonVentilatorMode } | { setting: VentilatorSettingKey; value: number }
export function validSetting(value: unknown, snapshot?: AnaesthSnapshot): value is CandidateSetting
export function settingValue(snapshot: AnaesthSnapshot, setting: CandidateSetting['setting']): string | number | undefined
