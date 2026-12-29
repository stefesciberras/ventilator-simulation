import type { LoppjuSimRuntimeMode } from './runtimeModes'
export type ClockAnchor = {
  revision: number
  generation: number
  elapsedMs: number
  paused: boolean
  speed: 0.5 | 1 | 1.5 | 2 | 4
}
export const CLOCK_REFRESH_MS: number
export function validClock(value: unknown): value is ClockAnchor
export function clockDue(previous: ClockAnchor | undefined, state: Pick<ClockAnchor, 'generation' | 'paused' | 'speed'>, ageMs: number): boolean
export function projectClock(anchor: ClockAnchor, ageMs: number): number
export function createSessionClock(now?: () => number): {
  readonly anchor: ClockAnchor | undefined
  receive(next: ClockAnchor, ageMs?: number): boolean
  suspend(): void
  lessonTime(): number | undefined
  advance(mode: LoppjuSimRuntimeMode, currentMs: number, tickMs: number, paused: boolean, speed: number, maxExtraMs: number): number
}
export type SessionClock = ReturnType<typeof createSessionClock>
