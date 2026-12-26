import { useEffect, useState } from 'react'
import { EdumonVentilatorControl } from '../edumon/EdumonVentilatorControl'
import type { MonitorPatientState } from '../edumon/types'
import type { CandidateSetting } from './anaesthSnapshot.mjs'

type Props = {
  ready: boolean
  revision?: number
  requested?: CandidateSetting
  requestSetting: (change: CandidateSetting) => void
}

// One draft is shared between Display and Controls, including when both are
// visible on desktop. Never queue two requests against a single revision.
export function useCandidateVentilatorSettings(connection: Props | null) {
  const { ready, revision, requested, requestSetting } = connection ?? {}
  const [draft, setDraft] = useState<{ change: CandidateSetting; revision?: number }>()
  const enabled = ready && !requested
  const editing = enabled && draft?.revision === revision ? draft?.change : undefined

  // A slider can emit many values during one gesture. Never send a draft
  // against a revision that changed while the candidate was editing.
  useEffect(() => {
    if (!draft) return
    if (!enabled || draft.revision !== revision) {
      setDraft(undefined)
      return
    }
    const timer = window.setTimeout(() => {
      requestSetting?.(draft.change)
      setDraft(undefined)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [draft, enabled, revision, requestSetting])

  return {
    disabled: !enabled,
    preview: editing ?? requested,
    request: (change: CandidateSetting) => setDraft({ change, revision }),
  }
}

export function CandidateVentilatorSettings({ patient, panel, settings }: {
  patient: MonitorPatientState
  panel?: boolean
  settings: ReturnType<typeof useCandidateVentilatorSettings>
}) {
  return <EdumonVentilatorControl
    patientState={patient}
    disabled={settings.disabled}
    candidate={{ ...settings, panel }}
  />
}
