import { LOPPJUSIM_RUNTIME_MODE_CONTRACTS, type LoppjuSimRuntimeMode } from '../core/runtimeModes'
import type { SimulationProductId } from '../core/SimulationProductAdapter'

export const modes = {
  standalone: { runtime: 'standalone', label: 'Standalone', detail: 'Run a simulator on this device.' },
  simulation: { runtime: 'simulation', label: 'Simulation', detail: 'One instructor and one candidate share a patient.' },
  classroom: { runtime: 'teaching', label: 'Classroom', detail: 'Each candidate runs their own case.' },
  remote: { runtime: 'self-directed', label: 'Remote', detail: 'Run an assigned case and answer MCQs at your own pace.' },
} as const satisfies Record<string, { runtime: LoppjuSimRuntimeMode; label: string; detail: string }>

export type SessionMode = keyof typeof modes
export type LiveMode = 'simulation' | 'classroom'
export type Product = Exclude<SimulationProductId, 'icu'>

export function modeFromSearch(search: string): SessionMode {
  const value = new URLSearchParams(search).get('sessionMode')
  return value && Object.hasOwn(modes, value) ? value as SessionMode : 'standalone'
}

export function canPrepare(mode: SessionMode, instructor: boolean) {
  return !LOPPJUSIM_RUNTIME_MODE_CONTRACTS[modes[mode].runtime].instructorAuthenticationRequired || instructor
}

export const displays = {
  mv: ['Ventilator', 'Physiological measurements'],
  anaesth: ['Patient monitor', 'Anaesthetic gases', 'Trends'],
} as const

export type Display = typeof displays[Product][number]
export type Participant = { id: string; role: 'instructor' | 'candidate' } |
  { id: string; role: 'display'; view: Display }

export interface Preparation {
  mode: LiveMode
  product: Product
  participants: readonly Participant[]
}

// A local plan carries no credentials or patient state. A future coordinator
// must verify identities and enforce the same limits on the server.
export function addParticipant(plan: Preparation, participant: Participant): Preparation {
  if (!['instructor', 'candidate', 'display'].includes(participant.role)) throw new Error('Unknown participant role.')
  if (!participant.id.trim() || plan.participants.some(p => p.id === participant.id)) {
    throw new Error('Each participant needs a distinct ID.')
  }
  if (participant.role === 'instructor' && plan.participants.length) throw new Error('Only one instructor is allowed.')
  if (participant.role !== 'instructor' && !plan.participants.some(p => p.role === 'instructor')) {
    throw new Error('An instructor must start the session.')
  }
  if (participant.role === 'candidate' && plan.mode === 'simulation' && plan.participants.some(p => p.role === 'candidate')) {
    throw new Error('Only one active candidate is allowed.')
  }
  if (participant.role === 'display') {
    if (plan.mode !== 'simulation' || !displays[plan.product].some(view => view === participant.view)) {
      throw new Error('Display unavailable for this session.')
    }
    return { ...plan, participants: [...plan.participants, { id: participant.id, role: 'display', view: participant.view }] }
  }
  return { ...plan, participants: [...plan.participants, { id: participant.id, role: participant.role }] }
}

export function selectDisplay(plan: Preparation, id: string, view: Display): Preparation {
  if (!displays[plan.product].some(option => option === view) || !plan.participants.some(p => p.id === id && p.role === 'display')) {
    throw new Error('Invalid display selection.')
  }
  return { ...plan, participants: plan.participants.map(p => p.id === id && p.role === 'display' ? { ...p, view } : p) }
}

export function canSendIntervention(mode: LiveMode, participant: Participant) {
  return mode === 'simulation' && (participant.role === 'candidate' || participant.role === 'instructor')
}

export interface ClassroomProgress {
  participantId: string
  name: string
  stageIndex: number | null
}

// Project only the fields needed by the instructor. A null stage means joined
// but not yet started. A branch may move backwards, so preserve the latest index.
export function updateClassroomRoster(roster: readonly ClassroomProgress[], progress: ClassroomProgress) {
  const { participantId, name, stageIndex } = progress
  if (!participantId.trim() || !name.trim() || (stageIndex !== null && (!Number.isSafeInteger(stageIndex) || stageIndex < 0))) {
    throw new Error('Invalid classroom progress.')
  }
  const row = { participantId, name: name.trim(), stageIndex }
  const index = roster.findIndex(p => p.participantId === participantId)
  return index < 0 ? [...roster, row] : roster.map((p, i) => i === index ? row : p)
}
