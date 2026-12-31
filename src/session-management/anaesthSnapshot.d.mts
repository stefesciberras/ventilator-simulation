import type { MonitorPatientState } from '../edumon/types'
import type { EdumonSimulationSpeed } from '../edumon/EdumonTopBar'

import type { RampOrigin } from '../core/transitionRecovery.mjs'
export function validMonitorPatient(value: unknown): value is MonitorPatientState
export function vitalInputs(patient: MonitorPatientState): MonitorPatientState
export function validVitals(value: unknown): value is MonitorPatientState
export interface ScenarioRamp {
  start: number
  tracks: { path: string; from: number; duration: number }[]
}
export interface AnaesthSnapshot {
  scenarioRamp?: ScenarioRamp
  ramp?: RampOrigin<MonitorPatientState>
  patient: MonitorPatientState
  paused: boolean
  speed: EdumonSimulationSpeed
  transition: number
}
export function validSnapshot(value: unknown): value is AnaesthSnapshot

import type { EdumonVentilatorMode, VentilatorSettingKey } from '../edumon/EdumonVentilatorControl'
export type CandidateSetting = { setting: 'mode'; value: EdumonVentilatorMode } | { setting: VentilatorSettingKey; value: number }
export type SimulationSetting = CandidateSetting | { setting: 'fiSevo'; value: number }
export function withFiSevo(patient: MonitorPatientState, value: number): MonitorPatientState
export function isFiSevoOnlyChange(previous: MonitorPatientState, next: MonitorPatientState): boolean
export function validSetting(value: unknown, snapshot?: AnaesthSnapshot): value is SimulationSetting
export function settingValue(snapshot: AnaesthSnapshot, setting: SimulationSetting['setting']): string | number | undefined
