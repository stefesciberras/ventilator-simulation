import { useState } from 'react'
import type { SimulationProductId } from '../core/SimulationProductAdapter'
import { waveformOptions, type DisplayConfiguration, type DisplayRole, type OptionalWaveform } from '../configuration/display'
import { ANAESTH_SCENARIO_MONITORING_CONTROLS } from '../edumon/scenarioMonitoring'
import { products } from './AlarmEditor'

const roles = ['instructor', 'candidate'] as const
const labels = { instructor: 'Instructor', candidate: 'Candidate' }

export function DisplayEditor({ values, disabled, onChange }: {
  values: DisplayConfiguration; disabled: boolean; onChange: (values: DisplayConfiguration) => void
}) {
  const [product, setProduct] = useState<SimulationProductId>('anaesth')
  const changeWave = (role: DisplayRole, slot: 'third' | 'fourth', value: string) => {
    const current = values.mv[role]
    const next = slot === 'third'
      ? { third: value as OptionalWaveform, fourth: current.fourth === value ? null : current.fourth }
      : { ...current, fourth: value ? value as OptionalWaveform : null }
    onChange({ ...values, mv: { ...values.mv, [role]: next } })
  }
  return <>
    <div className="settings-products" role="group" aria-label="Simulator">
      {(Object.keys(products) as SimulationProductId[]).map(id =>
        <button type="button" key={id} aria-pressed={product === id} onClick={() => setProduct(id)}>{products[id]}</button>)}
    </div>
    <p className="settings-note">{product === 'mv' ? 'Pressure and flow are always visible.' : 'Select the optional monitors to show at startup.'}</p>
    <fieldset className="settings-grid settings-display" disabled={disabled} aria-label={products[product] + ' display'}>
      {roles.map(role => <section key={role} className="settings-panel">
        <h3>{labels[role]}</h3>
        {product === 'mv' ? (['third', 'fourth'] as const).map(slot => <label key={slot}>
          {slot === 'third' ? 'Third waveform' : 'Fourth waveform'}
          <select aria-label={labels[role] + ' ' + slot + ' waveform'} value={values.mv[role][slot] ?? ''}
            onChange={event => changeWave(role, slot, event.target.value)}>
            {slot === 'fourth' && <option value="">Off</option>}
            {waveformOptions.map(option => <option key={option.value} value={option.value}
              disabled={slot === 'fourth' && option.value === values.mv[role].third}>{option.label}</option>)}
          </select>
        </label>) : ANAESTH_SCENARIO_MONITORING_CONTROLS.map(({ key, label }) => <label key={key}>
          {label}
          <input type="checkbox" aria-label={labels[role] + ' ' + label} checked={values[product][role][key]}
            onChange={event => onChange({ ...values, [product]: { ...values[product],
              [role]: { ...values[product][role], [key]: event.target.checked } } })} />
        </label>)}
      </section>)}
    </fieldset>
  </>
}
