import type { ConfigurationModule } from './contracts'
import { factoryDisplay, validDisplay, waveforms, type DisplayConfiguration, type OptionalWaveform } from './displayPin.mjs'

export const displayConfiguration: ConfigurationModule<'display', DisplayConfiguration> = {
  id: 'display', schemaVersion: 1, factory: factoryDisplay, valid: validDisplay,
}

const labels: Record<OptionalWaveform, string> = {
  volume: 'Volume', co2: 'CO₂', oesophagealPressure: 'Oesophageal pressure',
}
export const waveformOptions = waveforms.map(value => ({ value, label: labels[value] }))
export * from './displayPin.mjs'

// Existing live controls allow repeated traces. The published schema is
// stricter than a tab-local selection, which must recover without rewriting it.
export function validWaveformSelection(value: unknown): value is import('./displayPin.mjs').WaveformDisplaySettings {
  if (!value || typeof value !== 'object' || !('third' in value) || !('fourth' in value)) return false
  return waveforms.some(signal => signal === value.third) &&
    (value.fourth === null || waveforms.some(signal => signal === value.fourth))
}
