import { useEffect, useState } from 'react'
import { InteractiveSettingControls } from '../components/InteractiveSettingControls'
import type { MonitorPatientState } from '../edumon/types'
import { settingValue, type CandidateSetting } from './anaesthSnapshot.mjs'

type Props = {
  patient: MonitorPatientState
  ready: boolean
  revision?: number
  requested?: CandidateSetting
  requestSetting: (change: CandidateSetting) => void
}

export function CandidateVentilatorSettings({ patient, ready, revision, requested, requestSetting }: Props) {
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
      requestSetting(draft.change)
      setDraft(undefined)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [draft, enabled, revision, requestSetting])

  const shown = (setting: CandidateSetting['setting']) => {
    const preview = editing ?? requested
    const value = preview?.setting === setting ? preview.value : settingValue({ patient }, setting)
    return { key: setting, value, display: String(value), step: 1 }
  }

  return <InteractiveSettingControls
    controls={[
      { ...shown('fio2'), label: 'FiO₂', unit: '%', min: 21, max: 100 },
      { ...shown('peep'), label: 'PEEP', unit: 'cmH₂O', min: 0, max: 20 },
    ]}
    disabled={!enabled}
    onChange={(setting, value) => setDraft({ change: { setting, value }, revision })}
    overlayTargetSelector=".edumon-monitor-body"
    className="simulation-candidate-settings"
    ariaLabel="Request ventilator settings"
  />
}
