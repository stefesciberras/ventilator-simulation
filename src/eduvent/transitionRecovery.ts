import { captureRamp, validRamp, type PatientRamp, type RampOrigin } from '../core/transitionRecovery.mjs'
import { PATIENT_PROFILES } from '../patientProfiles'
import type { PatientSettings, VentilatorSettings } from '../simulation/types'
import type { TeachingAnchor } from '../teaching/session/useTeachingClock'

export type MvCheckpoint = { ramp: RampOrigin<PatientSettings>; time: number; generation: number }
export type MvPatient = PatientSettings & { transitionRecovery?: MvCheckpoint }
export type MvStageOrigin = { fromPatient: PatientSettings; fromVentilator: VentilatorSettings; start: number }
export type MvTransitionState = { stage?: MvStageOrigin; manual?: RampOrigin<PatientSettings> }
export type MvStageRecovery = MvTransitionState & { time: number }

export function validMvPatient(value: unknown): value is PatientSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as PatientSettings
  return (p.sex === 'male' || p.sex === 'female') &&
    Object.keys(PATIENT_PROFILES.Normal).every(key => key === 'sex' || Number.isFinite(p[key as keyof PatientSettings])) &&
    Object.keys(p).every(key => key === 'deadSpaceVolume' ? Number.isFinite(p.deadSpaceVolume) : Object.hasOwn(PATIENT_PROFILES.Normal, key))
}

// MV's integrator includes a sample window. Transport times are relative to
// the session origin, not to that private window or to a wall clock.
export function captureMv(ramp: PatientRamp<PatientSettings> | null, origin: number, now: number, generation: number) {
  const saved = captureRamp(ramp, origin)
  const time = now - origin
  if (!saved || !validRamp(saved, validMvPatient) || time < saved.start || time >= saved.start + saved.duration) return undefined
  return { ramp: saved, time, generation }
}

export function readMv(saved: MvCheckpoint | undefined, clock: TeachingAnchor | null | undefined, durationMs: number) {
  if (!saved || !validRamp(saved.ramp, validMvPatient) || ![5, 10, 30, 60].includes(saved.ramp.duration) ||
    saved.ramp.duration * 1000 !== durationMs || !Number.isSafeInteger(saved.generation) || saved.generation < 0 ||
    !Number.isFinite(saved.time) || saved.time < saved.ramp.start || saved.time >= saved.ramp.start + saved.ramp.duration ||
    (clock && (clock.mode !== 'simulation' || saved.generation !== clock.generation))) return null
  return { ...saved, time: Math.max(saved.time, (clock?.elapsedMs ?? 0) / 1000) }
}

export function validStageOrigin(value: MvStageOrigin | undefined, time: number): value is MvStageOrigin {
  return !!value && validMvPatient(value.fromPatient) && Number.isFinite(value.start) && value.start >= 0 &&
    Number.isFinite(time) && time >= value.start && !!value.fromVentilator &&
    Object.values(value.fromVentilator).every(v => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v))
}
