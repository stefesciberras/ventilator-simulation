import { alarmConfiguration } from './alarms'

export * from './contracts'
export * from './alarms'
export { resolveConfiguration, type ConfigurationContext } from './resolve'

// The registry is the list of available sections, not a list of planned UI.
// Each new module supplies its own typed schema, defaults and validation.
export const configurationModules = { alarms: alarmConfiguration } as const
export type ConfigurationModuleId = keyof typeof configurationModules
export type ConfigurationValues<Id extends ConfigurationModuleId> =
  ReturnType<(typeof configurationModules)[Id]['factory']>
