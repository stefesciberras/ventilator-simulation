import type { MonitorPatientState } from '../edumon/types'
import type { EdumonSimulationSpeed } from '../edumon/EdumonTopBar'

export interface AnaesthSnapshot {
  patient: MonitorPatientState
  paused: boolean
  speed: EdumonSimulationSpeed
  transition: number
}
export function validSnapshot(value: unknown): value is AnaesthSnapshot
