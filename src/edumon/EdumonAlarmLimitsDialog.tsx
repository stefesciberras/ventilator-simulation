import { useEffect, useState } from 'react'
import { SharedAlarmLimitsDialog } from '../alarms/SharedAlarmLimits'
import { SharedAlarmLimitsControl } from '../alarms/SharedAlarmLimitsControl'
import { edumonAlarmLimits, legacyAlarmLimits } from './alarmLimits.mjs'
import { DEFAULT_EDUMON_ALARM_LIMITS, type EdumonAlarmLimits } from './alarmDefinitions'
import { EDUMON_MONITOR_DISPLAY_ACTION_IDS, useMonitorDisplayEnabled } from './monitorDisplayActions'
import type { EdumonCommonMeasurementId } from './commonMonitorProfile'
import { registerSimulationResetHandler } from '../core/simulationReset'

interface Props {
  open: boolean
  limits: EdumonAlarmLimits
  placement?: { platform: string; measurements: readonly EdumonCommonMeasurementId[] }
  disabled?: boolean
  contained?: boolean
  onChange: (limits: EdumonAlarmLimits) => void
  onAdjustmentComplete?: (key: keyof EdumonAlarmLimits, from: number, to: number) => void
  onClose: () => void
}

export function EdumonAlarmLimitsDialog({
  open,
  limits,
  placement,
  disabled = false,
  contained = false,
  onChange,
  onAdjustmentComplete,
  onClose,
}: Props) {
  const [openedFromSharedControl, setOpenedFromSharedControl] = useState(false)
  const dialogOpen = open || openedFromSharedControl
  const artEnabled = useMonitorDisplayEnabled(EDUMON_MONITOR_DISPLAY_ACTION_IDS.invasiveBloodPressure)
  const capnographyEnabled = useMonitorDisplayEnabled(EDUMON_MONITOR_DISPLAY_ACTION_IDS.capnography)
  const temperatureEnabled = useMonitorDisplayEnabled(EDUMON_MONITOR_DISPLAY_ACTION_IDS.temperature)
  const displayed = placement?.measurements.filter(id => {
    if (id === 'arterial-pressure') return artEnabled && document.documentElement.getAttribute('data-edumon-invasive-bp-visible') !== 'false'
    if (id === 'etco2') return capnographyEnabled
    if (id === 'temperature') return temperatureEnabled
    return true
  })

  useEffect(() => registerSimulationResetHandler(() => {
    if (disabled) return
    setOpenedFromSharedControl(false)
    onClose()
    onChange(placement ? { ...DEFAULT_EDUMON_ALARM_LIMITS } : { ...limits, ...legacyAlarmLimits.defaults })
  }), [disabled, limits, onChange, onClose, placement])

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
        definitions={placement ? edumonAlarmLimits.definitions : legacyAlarmLimits.definitions}
        placement={placement && displayed ? { platform: placement.platform, displayed } : undefined}
        disabled={disabled}
        contained={contained}
        onChange={onChange}
        onAdjustmentComplete={onAdjustmentComplete}
        onClose={close}
      />
    </>
  )
}
