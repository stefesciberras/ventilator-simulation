export type RampOrigin<T> = { from: T; start: number; duration: number }
export type PatientRamp<T> = RampOrigin<T> & { to: T }
export function captureRamp<T>(ramp: PatientRamp<T> | null, origin?: number): RampOrigin<T> | undefined
export function validRamp<T>(value: unknown, validFrom: (value: unknown) => value is T): value is RampOrigin<T>
export function recoverRamp<T>(saved: unknown, target: T, time: number, validFrom: (value: unknown) => value is T, origin?: number): PatientRamp<T> | null
export function prepareTransition<T>(saved: unknown, target: T, time: number, validFrom: (value: unknown) => value is T,
  interpolate: (from: T, to: T, fraction: number) => T, origin?: number): { ramp: PatientRamp<T> | null; effective: T }
