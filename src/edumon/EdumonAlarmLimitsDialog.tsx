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
  resetDisabled?: boolean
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
  resetDisabled = false,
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

  const resetLimits = () => {
    if (disabled || resetDisabled) return
    // Include all configured pairs, even on hidden tabs. ICU and legacy
    // sessions only own their three pairs, not saved Anaesth preferences.
    const defaults = placement ? DEFAULT_EDUMON_ALARM_LIMITS : legacyAlarmLimits.defaults
    const keys = Object.keys(defaults) as (keyof EdumonAlarmLimits)[]
    const next = { ...limits, ...defaults }
    const changed = keys.filter(key => limits[key] !== next[key])
    if (!changed.length) return
    onChange(next)
    for (const key of changed) onAdjustmentComplete?.(key, limits[key], next[key])
  }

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
        onReset={resetLimits}
        resetDisabled={resetDisabled}
        onClose={close}
      />
    </>
  )
}
