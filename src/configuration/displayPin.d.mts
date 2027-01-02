import type { SimulationProductId as Product } from '../core/SimulationProductAdapter'
import type { MONITOR_DISPLAY_ACTION_IDS } from '../core/monitorDisplayCapabilities'

export type DisplayRole = 'instructor' | 'candidate'
export type MonitorProfile = Record<keyof typeof MONITOR_DISPLAY_ACTION_IDS, boolean>
export type OptionalWaveform = 'volume' | 'co2' | 'oesophagealPressure'
export type WaveformDisplaySettings = { third: OptionalWaveform; fourth: OptionalWaveform | null }
export type DisplayConfiguration = {
  [P in Product]: Record<DisplayRole, P extends 'mv' ? WaveformDisplaySettings : MonitorProfile>
}
export type DisplayProfile<P extends Product> = DisplayConfiguration[P][DisplayRole]
export type DisplayPin<P extends Product = Product> = {
  product: P; schemaVersion: 1; revision: number; profiles: DisplayConfiguration[P]
}
export const waveforms: readonly OptionalWaveform[]
export function factoryDisplay(): DisplayConfiguration
export function validDisplayProfile<P extends Product>(product: P, value: unknown): value is DisplayProfile<P>
export function validDisplay(value: unknown): value is DisplayConfiguration
export function validDisplayPin<P extends Product>(product: P, pin: unknown): pin is DisplayPin<P>
export function displayFor<P extends Product>(pin: DisplayPin<P>, role: DisplayRole): DisplayProfile<P>
export function displayFor<P extends Product>(pin: DisplayPin<P>, role: 'slave', controllingRole: DisplayRole): DisplayProfile<P>
