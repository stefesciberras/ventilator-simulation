import { useEffect, useId, useRef, useState, type TouchEvent } from 'react'
import { alarmLimitTabs, type AlarmLimitPlacement } from './alarmLimitTabs'
import './SharedAlarmLimits.css'

export interface SharedAlarmLimitPairDefinition<T extends object> extends AlarmLimitPlacement {
  id: string
  label: string
  unit: string
  min: number
  max: number
  step: number
  lowKey: keyof T
  highKey: keyof T
}

type Handle = 'low' | 'high'
type Adjustment = { handle: Handle; from: number; to: number }

export function VerticalDualAlarmSlider({
  label,
  unit,
  min,
  max,
  step,
  low,
  high,
  disabled = false,
  largeTargets = false,
  onLowChange,
  onHighChange,
  onAdjustmentComplete,
}: {
  label: string
  unit: string
  min: number
  max: number
  step: number
  low: number
  high: number
  disabled?: boolean
  largeTargets?: boolean
  onLowChange: (value: number) => void
  onHighChange: (value: number) => void
  onAdjustmentComplete?: (adjustment: Adjustment) => void
}) {
  const finiteLow = Number.isFinite(low) ? low : min
  const finiteHigh = Number.isFinite(high) ? high : max
  const safeLow = Math.min(Math.max(min, finiteLow), Math.max(min, finiteHigh))
  const safeHigh = Math.max(Math.min(max, finiteHigh), safeLow)
  const span = Math.max(0.0001, max - min)
  const lowPct = ((safeLow - min) / span) * 100
  const highPct = ((safeHigh - min) / span) * 100
  const dragging = useRef<{ pointerId: number; handle: 'low' | 'high' | null; offset: number } | null>(null)
  // Only actual slider input contributes to an adjustment, never prop changes.
  const adjustment = useRef<Adjustment | null>(null)
  const finish = () => {
    const completed = adjustment.current
    adjustment.current = null
    if (completed && completed.from !== completed.to) onAdjustmentComplete?.(completed)
  }
  // Keep the original value scale even when enlarging the hit area.
  const travel = 170
  const handleSize = largeTargets ? 44 : 20
  const lowTop = (1 - lowPct / 100) * travel
  const highTop = (1 - highPct / 100) * travel
  const precision = step < 1 ? Math.max(0, Math.ceil(-Math.log10(step))) : 0

  const quantise = (value: number) => {
    const stepped = min + Math.round((value - min) / step) * step
    return Number(Math.min(max, Math.max(min, stepped)).toFixed(precision))
  }

  const setValue = (handle: 'low' | 'high', value: number) => {
    if (disabled) return
    const next = quantise(value)
    const bounded = handle === 'low' ? Math.min(next, safeHigh) : Math.max(next, safeLow)
    const from = handle === 'low' ? safeLow : safeHigh
    if (onAdjustmentComplete && bounded !== from) {
      if (adjustment.current?.handle !== handle) finish()
      adjustment.current ??= { handle, from, to: bounded }
      adjustment.current.to = bounded
    }
    if (handle === 'low') {
      if (!largeTargets || bounded !== safeLow) onLowChange(bounded)
    } else if (!largeTargets || bounded !== safeHigh) onHighChange(bounded)
  }

  const fromPointer = (clientY: number, track: HTMLDivElement) => {
    const rect = track.getBoundingClientRect()
    const usableTop = rect.top + handleSize / 2
    const usableHeight = Math.max(1, rect.height - handleSize)
    const fraction = Math.min(1, Math.max(0, (usableTop + usableHeight - clientY) / usableHeight))
    return quantise(min + fraction * span)
  }

  const start = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || dragging.current || event.button !== 0) return
    event.preventDefault()
    finish()
    const track = event.currentTarget
    const y = event.clientY - track.getBoundingClientRect().top - handleSize / 2
    const value = fromPointer(event.clientY, track)
    const closerToLow = largeTargets
      ? Math.abs(y - lowTop) <= Math.abs(y - highTop)
      : Math.abs(value - safeLow) <= Math.abs(value - safeHigh)
    const handle = closerToLow ? 'low' : 'high'
    const distance = y - (handle === 'low' ? lowTop : highTop)
    // Grabbing the edge of a handle must not change its value on contact.
    const grab = largeTargets && Math.abs(distance) <= handleSize / 2
    dragging.current = {
      pointerId: event.pointerId,
      handle: grab && safeLow === safeHigh ? null : handle,
      offset: grab ? distance : 0,
    }
    track.setPointerCapture(event.pointerId)
    if (!grab) setValue(handle, value)
  }

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragging.current
    if (!drag || drag.pointerId !== event.pointerId || disabled) return
    event.preventDefault()
    const next = fromPointer(event.clientY - drag.offset, event.currentTarget)
    // When the handles coincide, let the first movement select which one to pull away.
    if (!drag.handle && next === safeLow) return
    drag.handle ??= next > safeHigh ? 'high' : 'low'
    setValue(drag.handle, next)
  }

  const stop = (event: React.PointerEvent<HTMLDivElement>) => {
    if (dragging.current?.pointerId !== event.pointerId) return
    dragging.current = null
    finish()
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const key = (handle: 'low' | 'high', value: number, event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight'
      ? 1
      : event.key === 'ArrowDown' || event.key === 'ArrowLeft'
        ? -1
        : 0
    if (!direction) return
    event.preventDefault()
    if (!event.repeat) finish()
    setValue(handle, value + direction * step)
  }

  const endKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!dragging.current && event.key.startsWith('Arrow')) finish()
  }

  return (
    <div className={`alarm-slider-card vertical-dual-card shared-alarm-limit-card ${disabled ? 'disabled' : ''}`}>
      <span>{label}</span>
      <strong className="shared-alarm-current-limit shared-alarm-current-limit-high">
        {safeHigh} <small>{unit}</small>
      </strong>
      <div className="vertical-dual-slider-wrap">
        <div
          className="vertical-dual-range"
          style={{ height: travel + handleSize }}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={stop}
          onPointerCancel={stop}
          onLostPointerCapture={stop}
        >
          <div className="vertical-dual-track" />
          <div
            className="vertical-dual-active"
            style={{ bottom: handleSize / 2 + lowPct * travel / 100, height: (highPct - lowPct) * travel / 100 }}
          />
          <div
            className="vertical-dual-handle high"
            style={{ top: `${highTop}px` }}
            role="slider"
            aria-orientation="vertical"
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled}
            aria-label={`${label} maximum alarm limit`}
            aria-valuemin={safeLow}
            aria-valuemax={max}
            aria-valuenow={safeHigh}
            onKeyDown={(event) => key('high', safeHigh, event)}
            onKeyUp={endKey}
            onBlur={() => { if (!dragging.current) finish() }}
          />
          <div
            className="vertical-dual-handle low"
            style={{ top: `${lowTop}px` }}
            role="slider"
            aria-orientation="vertical"
            tabIndex={disabled ? -1 : 0}
            aria-disabled={disabled}
            aria-label={`${label} minimum alarm limit`}
            aria-valuemin={min}
            aria-valuemax={safeHigh}
            aria-valuenow={safeLow}
            onKeyDown={(event) => key('low', safeLow, event)}
            onKeyUp={endKey}
            onBlur={() => { if (!dragging.current) finish() }}
          />
        </div>
      </div>
      <strong className="shared-alarm-current-limit shared-alarm-current-limit-low">
        {safeLow} <small>{unit}</small>
      </strong>
    </div>
  )
}

// Stop both the workspace's two-finger swipe and the tablet's document-level
// swipe. CSS touch-action on the track handles native scrolling separately.
const containTouch = (event: TouchEvent) => event.stopPropagation()

export function AlarmLimitActions({ onReset, resetDisabled, onClose }: {
  onReset: () => void
  resetDisabled: boolean
  onClose: () => void
}) {
  return (
    <div className="alarm-limit-actions">
      <button type="button" disabled={resetDisabled} onClick={onReset}>Reset to defaults</button>
      <button className="alarm-dialog-done" type="button" onClick={onClose}>Done</button>
    </div>
  )
}

export function SharedAlarmLimitsDialog<T extends object>({
  open,
  values,
  definitions,
  placement,
  disabled = false,
  contained = false,
  title = 'Alarm limits',
  lockedMessage = 'Alarm limits are controlled by the instructor.',
  onChange,
  onAdjustmentComplete,
  onReset,
  resetDisabled = false,
  onClose,
}: {
  open: boolean
  values: T
  definitions: SharedAlarmLimitPairDefinition<T>[]
  placement?: { platform: string; displayed: readonly string[] }
  disabled?: boolean
  contained?: boolean
  title?: string
  lockedMessage?: string
  onChange: (values: T) => void
  onAdjustmentComplete?: (key: keyof T, from: number, to: number) => void
  onReset: () => void
  resetDisabled?: boolean
  onClose: () => void
}) {
  const id = useId()
  const [selected, setSelected] = useState('Main')
  const groups = open && placement ? alarmLimitTabs(definitions, placement.platform, placement.displayed) : []
  const active = groups.find(group => group.tab === selected) ?? groups[0]
  // A removed group must not reclaim selection when its monitor returns.
  const activeTab = active?.tab
  useEffect(() => {
    if (activeTab && activeTab !== selected) setSelected(activeTab)
  }, [activeTab, selected])
  if (!open) return null
  const visible = placement ? active?.definitions ?? [] : definitions
  const close = () => {
    setSelected('Main')
    onClose()
  }
  const update = (definition: SharedAlarmLimitPairDefinition<T>, low: number, high: number) => onChange({
    ...values,
    [definition.lowKey]: low,
    [definition.highKey]: high,
  })

  return (
    <div className={`alarm-dialog-backdrop shared-alarm-limits-backdrop ${contained ? 'contained' : ''}`} onClick={close}
      onTouchStart={active ? containTouch : undefined}
      onTouchMove={active ? containTouch : undefined}
      onTouchEnd={active ? containTouch : undefined}
      onTouchCancel={active ? containTouch : undefined}>
      <section className="alarm-dialog shared-alarm-limits-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <div className="alarm-dialog-title"><strong>{title}</strong><button type="button" onClick={close}>×</button></div>
        {disabled && <div className="shared-alarm-limits-locked">{lockedMessage}</div>}
        <div className={active ? 'shared-alarm-limit-groups' : undefined}>
          {active && <div role="tablist" aria-orientation="vertical" aria-label="Alarm groups" className="shared-alarm-limit-tabs">
            {groups.map(({ tab }, index) => (
              <button type="button" key={tab} role="tab" id={id + tab} aria-controls={id}
                aria-selected={tab === active.tab} tabIndex={tab === active.tab ? 0 : -1}
                onClick={() => setSelected(tab)}
                onKeyDown={event => {
                  const next = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? (index + 1) % groups.length
                    : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? (index + groups.length - 1) % groups.length
                    : event.key === 'Home' ? 0 : event.key === 'End' ? groups.length - 1 : -1
                  if (next < 0) return
                  event.preventDefault()
                  setSelected(groups[next].tab)
                  document.getElementById(id + groups[next].tab)?.focus()
                }}>{tab}</button>
            ))}
          </div>}
          <div className={active ? 'alarm-slider-grid shared-alarm-limits-grid tabbed' : 'alarm-slider-grid shared-alarm-limits-grid'}
            id={active ? id : undefined} role={active ? 'tabpanel' : undefined} aria-labelledby={active ? id + active.tab : undefined}>
            {visible.map((definition) => {
              const rawLow = Number(values[definition.lowKey])
              const rawHigh = Number(values[definition.highKey])
              const low = Number.isFinite(rawLow) ? rawLow : definition.min
              const high = Number.isFinite(rawHigh) ? rawHigh : definition.max
              return (
                <VerticalDualAlarmSlider
                  key={definition.id}
                  {...definition}
                  low={low}
                  high={high}
                  disabled={disabled}
                  largeTargets={Boolean(active)}
                  onAdjustmentComplete={onAdjustmentComplete && (({ handle, from, to }) =>
                    onAdjustmentComplete(handle === 'low' ? definition.lowKey : definition.highKey, from, to))}
                  onLowChange={(value) => update(definition, Math.min(value, high), high)}
                  onHighChange={(value) => update(definition, low, Math.max(value, low))}
                />
              )
            })}
          </div>
        </div>
        <AlarmLimitActions onReset={onReset} resetDisabled={disabled || resetDisabled} onClose={close} />
      </section>
    </div>
  )
}
