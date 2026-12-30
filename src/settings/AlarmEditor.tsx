import { useState } from 'react'
import { monitorAlarms, mvAlarms, mvLowSpo2Threshold } from '../alarms/alarmConfig'
import { edumonAlarmLimits, legacyAlarmLimits, type EdumonAlarmLimits } from '../edumon/alarmLimits.mjs'
import { mvRanges, type AlarmConfiguration } from '../configuration/alarms'
import type { AlarmLimits } from '../alarmTypes'
import type { SimulationProductId } from '../core/SimulationProductAdapter'

export const products: Record<SimulationProductId, string> = { anaesth: 'Anaesth', mv: 'MV', icu: 'ICU' }
const common = new Set(['asystole', 'vf', 'spo2Low', 'spo2High', 'heartRateLow', 'heartRateHigh',
  'mapLow', 'mapHigh', 'nibpMapLow', 'nibpMapHigh'])
const mvRows: [string, string, keyof AlarmLimits, (keyof AlarmLimits)?][] = [
  ['Pressure limit', 'cmH₂O', 'pressureLimit'], ['Peak pressure', 'cmH₂O', 'peakPressure'],
  ['Apnoea time', 's', 'apneaTime'], ['Minute ventilation', 'L/min', 'minuteVentilationMin', 'minuteVentilationMax'],
  ['Tidal volume', 'mL', 'tidalVolumeMin', 'tidalVolumeMax'], ['Respiratory rate', '/min', 'respiratoryRateMin', 'respiratoryRateMax'],
  ['Saved CO₂ bounds', 'mmHg', 'co2Min', 'co2Max'],
]

interface EditorProps {
  values: AlarmConfiguration
  onChange: (values: AlarmConfiguration) => void
  disabled: boolean
}

function LimitInput({ label, value, range, onChange }: {
  label: string
  value: number
  range: readonly [number, number, number]
  onChange: (value: number) => void
}) {
  const [min, max, step] = range
  const invalid = !Number.isFinite(value) || value < min || value > max ||
    Math.abs((value - min) / step - Math.round((value - min) / step)) > 1e-8
  return <input aria-label={label} type="number" min={min} max={max} step={step} required
    aria-invalid={invalid} value={Number.isFinite(value) ? value : ''}
    onChange={event => onChange(event.currentTarget.valueAsNumber)} />
}

function Limits({ product, values, onChange }: EditorProps & { product: SimulationProductId }) {
  const mv = product === 'mv'
  const pairs = product === 'icu' ? legacyAlarmLimits.definitions : edumonAlarmLimits.definitions
  const mvInput = (key: keyof AlarmLimits, label: string) =>
    <LimitInput label={label} range={mvRanges[key]} value={values.mvLimits[key]}
      onChange={n => onChange({ ...values, mvLimits: { ...values.mvLimits, [key]: n } })} />
  const monitorInput = (key: keyof EdumonAlarmLimits, label: string, range: [number, number, number]) =>
    <LimitInput label={label} range={range} value={values.monitorLimits[key]}
      onChange={n => onChange({ ...values, monitorLimits: { ...values.monitorLimits, [key]: n } })} />
  return <section className="settings-panel" aria-label="Default limits">
    <h2>Default limits</h2>
    <div className="settings-limit-row settings-row-head"><span>Measurement</span><span>Low</span><span>High</span></div>
    {mv ? mvRows.map(([label, unit, a, b]) => {
      const wrongOrder = b ? values.mvLimits[a] > values.mvLimits[b] : a === 'peakPressure' && values.mvLimits[a] > values.mvLimits.pressureLimit
      return <div key={a} className="settings-limit-row">
        <span>{label}<small>{unit}</small></span>
        {b ? mvInput(a, label + ' low') : <span aria-hidden="true">—</span>}
        {mvInput(b ?? a, label + (b ? ' high' : ''))}
        {wrongOrder && <small className="settings-error">{b ? 'Low cannot exceed high.' : 'Peak pressure cannot exceed the pressure limit.'}</small>}
      </div>
    }) : pairs.map(({ label, id, unit, lowKey, highKey, min, max, step }) =>
      <div key={id} className="settings-limit-row">
        <span>{label}<small>{unit}{product === 'anaesth' && legacyAlarmLimits.definitions.some(pair => pair.id === id) ? ' · Shared with ICU' : ''}</small></span>
        {monitorInput(lowKey, label + ' low', [min, max, step])}
        {monitorInput(highKey, label + ' high', [min, max, step])}
        {values.monitorLimits[lowKey] > values.monitorLimits[highKey] && <small className="settings-error">Low cannot exceed high.</small>}
      </div>)}
    {mv && <p className="settings-note">Low SpO₂ is fixed below {mvLowSpo2Threshold}%. The saved CO₂ bounds do not trigger a banner.</p>}
  </section>
}

function Priorities({ product, values, onChange }: EditorProps & { product: SimulationProductId }) {
  const rows = product === 'mv'
    ? Object.values(mvAlarms).filter(alarm => alarm.key !== 'oxygenFailure').map(alarm => ({
      ...alarm, rank: values.mvPriorities[alarm.key], shared: false,
      change: (rank: number) => onChange({ ...values, mvPriorities: { ...values.mvPriorities, [alarm.key]: rank } }),
    }))
    : Object.values(monitorAlarms).filter(alarm => alarm.key !== 'bisLow' && alarm.key !== 'bisHigh' &&
      (product !== 'icu' || common.has(alarm.key))).map(alarm => ({
      ...alarm, rank: values.monitorPriorities[alarm.key], shared: product === 'anaesth' && common.has(alarm.key),
      change: (rank: number) => onChange({ ...values, monitorPriorities: { ...values.monitorPriorities, [alarm.key]: rank } }),
    }))
  return <section className="settings-panel" aria-label="Banner priorities">
    <h2>Banner priorities</h2>
    <p className="settings-note">10 takes precedence over 1. Equal priorities use severity, then the most recent activation.</p>
    {rows.map(row => <label key={row.key} className="settings-rank-row">
      <span>{row.label}<small>{row.priority === 'critical' ? 'Critical' : 'Warning'}{row.shared ? ' · Shared with ICU' : ''}</small></span>
      <select aria-label={row.label + ' priority'} value={row.rank} onChange={event => row.change(Number(event.target.value))}>
        {Array.from({ length: 10 }, (_, i) => <option key={i} value={10 - i}>{10 - i}</option>)}
      </select>
    </label>)}
  </section>
}

export function AlarmEditor(props: EditorProps) {
  const [product, setProduct] = useState<SimulationProductId>('anaesth')
  return <>
    <div className="settings-products" role="group" aria-label="Simulator">
      {(Object.keys(products) as SimulationProductId[]).map(id =>
        <button type="button" key={id} aria-pressed={product === id} onClick={() => setProduct(id)}>{products[id]}</button>)}
    </div>
    {product === 'icu' && <p className="settings-note">ICU uses the same limits and priorities as Anaesth for these alarms. Edits apply to both.</p>}
    <fieldset className="settings-grid" disabled={props.disabled} aria-label={products[product] + ' alarms'}>
      <Limits {...props} product={product} />
      <Priorities {...props} product={product} />
    </fieldset>
  </>
}
