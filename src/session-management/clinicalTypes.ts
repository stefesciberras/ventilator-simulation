import type { EdusimActionEffectTarget } from '../edusim/actions/ActionEffect'

export type ClinicalTarget = Extract<EdusimActionEffectTarget, 'haemodynamics.heartRate' | 'haemodynamics.meanArterialPressure' | 'respiration.drive' | 'anaesthesia.hypnoticEffect'>
export type ClinicalCommand =
  | { op: 'override'; target: ClinicalTarget }
  | { op: 'pulse' | 'start' | 'select' | 'level' | 'stop'; action: string; intensity: number; instance: string | null; version: number }
  | { op: 'grant'; action: string; allowed: boolean }

// No executable effects travel on the wire. Resolve each index against the pinned catalogue.
export type ClinicalCheckpoint = {
  /** Optional instructor measurement seed. Not an action or a display setting. */
  bisIndex?: number
  bisSample?: import('../edumon/bisRecovery').BisSample
  at: number
  position: number
  counter: number
  effects: [number, number, number, number, number, number | null][]
  toggles: [number, number, number, string, number][]
  selections: [number, number][]
  grants: number[]
}
export type ClinicalAdapter = {
  catalogue: string
  checkpoint: (position: number) => ClinicalCheckpoint
  restore: (state: ClinicalCheckpoint) => void
  approve: (command: ClinicalCommand, actor: 'instructor' | 'candidate') => boolean
  apply: (command: ClinicalCommand, id: string, at: number, recovering: boolean) => void
  reset: () => void
  clock: () => number
  report: (message: string) => void
}
