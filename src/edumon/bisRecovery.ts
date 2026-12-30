import { bisTargetForDepth } from './sharedAnaestheticMeasurements.mjs'

export const BIS_SAMPLE_INTERVAL_SECONDS = 0.75
export const BIS_JITTER = 7

export type BisReading = { index: number; displayed: number }
export type BisSample = BisReading & { time: number; phase: number; jitter: number }
export type BisSource = { time: number; scope: string; localKey: string | null; recover: boolean }

const inRange = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 100

export function validBisSample(value: unknown): value is BisSample {
  const sample = value as BisSample
  return inRange(sample?.index) && inRange(sample.displayed) && Number.isInteger(sample.displayed) &&
    Number.isFinite(sample.time) && sample.time >= 0 && sample.time <= Number.MAX_SAFE_INTEGER &&
    Number.isFinite(sample.phase) && sample.phase >= 0 && sample.phase < BIS_SAMPLE_INTERVAL_SECONDS &&
    Number.isFinite(sample.jitter) && Math.abs(sample.jitter) <= BIS_JITTER
}

// Legacy readers have only the last display and an untimed room index.
export function initialLinkedBis(depth: number, saved?: BisReading, checkpoint?: number): BisReading {
  if (saved && (depth === 5 || saved.index < 100)) return saved
  const index = inRange(checkpoint) && (depth === 5 || checkpoint < 100)
    ? checkpoint : bisTargetForDepth(depth)
  return { index, displayed: Math.round(index) }
}

// Equal timestamps retain the local presentation. A later instructor sample
// supersedes a stale tab. A new monitor must never inherit a different run.
export function recoverBis(time: number, depth: number, local?: BisReading, authority?: BisSample,
  legacyIndex?: number): BisSample {
  const saved = validBisSample(local) ? local : undefined
  if (validBisSample(authority) && (!saved || authority.time > saved.time)) return authority
  if (saved) return saved
  const legacy = local && !('time' in local) && inRange(local.index) && inRange(local.displayed) ? local : undefined
  return { ...initialLinkedBis(depth, legacy, legacyIndex), time, phase: 0, jitter: 0 }
}

export function localBisScope(owner: string | null, stage: string | null, assignment?: string,
  assignmentId?: string, learner?: string): string | null {
  if (!owner || (assignment && (!stage || !assignmentId || !learner))) return null
  return JSON.stringify([owner, learner ?? null, stage, assignmentId ?? null])
}
