import { useEffect, useState } from 'react'
import { SharedAlarmLimitsDialog } from '../alarms/SharedAlarmLimits'
import { SharedAlarmLimitsControl } from '../alarms/SharedAlarmLimitsControl'
import { edumonAlarmLimits } from './alarmLimits.mjs'
import { DEFAULT_EDUMON_ALARM_LIMITS, type EdumonAlarmLimits } from './alarmDefinitions'
import { registerSimulationResetHandler } from '../core/simulationReset'

interface Props {
  open: boolean
  limits: EdumonAlarmLimits
  disabled?: boolean
  contained?: boolean
  onChange: (limits: EdumonAlarmLimits) => void
  onClose: () => void
}

export function EdumonAlarmLimitsDialog({
  open,
  limits,
  disabled = false,
  contained = false,
  onChange,
  onClose,
}: Props) {
  const [openedFromSharedControl, setOpenedFromSharedControl] = useState(false)
  const dialogOpen = open || openedFromSharedControl

  useEffect(() => registerSimulationResetHandler(() => {
    if (disabled) return
    setOpenedFromSharedControl(false)
    onClose()
    onChange({ ...DEFAULT_EDUMON_ALARM_LIMITS })
  }), [disabled, onChange, onClose])

  const close = () => {
    setOpenedFromSharedControl(false)
    onClose()
  }

  return (
    <>
      <SharedAlarmLimitsControl disabled={disabled} onOpen={() => setOpenedFromSharedControl(true)} />
      <SharedAlarmLimitsDialog
        open={dialogOpen}
        values={limits}
        definitions={edumonAlarmLimits.definitions}
        disabled={disabled}
        contained={contained}
        onChange={onChange}
        onClose={close}
      />
    </>
  )
}
