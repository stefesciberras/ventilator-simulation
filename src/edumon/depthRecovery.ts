import { readLocalCheckpoint } from '../core/useLocalCheckpoint'
import { localBisScope } from './bisRecovery'
import type { EdumonSimulationSpeed } from './EdumonTopBar'
import type { AnaestheticDepth, MonitorPatientState } from './types'

type DepthState = NonNullable<MonitorPatientState['anaestheticPhysiology']>
export type DepthCheckpoint = {
  physiology: DepthState
  autoDepth: AnaestheticDepth
  time: number
  paused: boolean
  speed: EdumonSimulationSpeed
}

export const depthKey = (scope: string | null) => scope && 'loppjusim.local-depth:' + scope

const isDepth = (n: unknown): n is AnaestheticDepth => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 5
const validResponse = (n: unknown) => typeof n === 'number' && Math.abs(n) <= 1

export function validDepth(saved: DepthCheckpoint, origin: number) {
  const physiology = saved?.physiology
  const baseline = physiology?.responseBaseline
  return isDepth(physiology?.depthOfAnaesthesia) &&
    validResponse(physiology.anaestheticSensitivity) && validResponse(physiology.anaestheticResponse) &&
    (!baseline || [baseline.heartRate, baseline.systolicPressure, baseline.diastolicPressure,
      baseline.spontaneousRespiratoryRate].every(Number.isFinite)) &&
    isDepth(saved.autoDepth) &&
    Number.isFinite(saved.time) && saved.time >= origin && saved.time <= Number.MAX_SAFE_INTEGER &&
    typeof saved.paused === 'boolean' && [0.5, 1, 1.5, 2, 4].includes(saved.speed)
}

// Only an ordinary standalone reload can be seeded before the first patient
// render. A possible stage must pass the scenario runtime's own checks first.
export function initialDepth(product: string, origin: number) {
  const params = new URLSearchParams(location.search)
  if (params.has('assignment') || params.has('scenario')) return
  try {
    if (localStorage.getItem('loppjusim.scenario-runtime:' + location.pathname)) return
    const key = depthKey(localBisScope(product + ':standalone', null))
    if (!key) return
    const saved = readLocalCheckpoint<DepthCheckpoint>(key)
    if (saved && validDepth(saved, origin)) return saved
  } catch { /* Optional storage */ }
}

// Never replay a depth change: its effect has already been applied. The model
// needs the original baseline for the next change, not a second reduction.
export function withDepth(patient: MonitorPatientState, saved: DepthCheckpoint): MonitorPatientState {
  const { depthOfAnaesthesia, responseBaseline, anaestheticResponse, anaestheticSensitivity } = saved.physiology
  return { ...patient, anaestheticPhysiology: {
    depthOfAnaesthesia, anaestheticResponse, anaestheticSensitivity, ...(responseBaseline ? { responseBaseline } : {}),
  } }
}
