import type { SharedScenarioAuthoringDocument } from './authoringTypes'

const format = 'loppjusim-scenario'

export function serializeScenarioFile<T>(document: SharedScenarioAuthoringDocument<T>) {
  return JSON.stringify({ format, schemaVersion: 1, document }, null, 2)
}

export function parseScenarioFile<T>(text: string, product: SharedScenarioAuthoringDocument<T>['product']) {
  const file = JSON.parse(text)
  if (file?.format !== format || file.schemaVersion !== 1) {
    throw new Error('Unsupported scenario file. Use a LoppjuSIM .loppjusim.json export.')
  }
  const doc = file.document as SharedScenarioAuthoringDocument<T>
  if (doc?.product !== product || doc.schemaVersion !== 1 || !Array.isArray(doc.stages) ||
      !doc.stages.length || !Array.isArray(doc.branches)) {
    throw new Error('Invalid LoppjuSIM scenario or wrong simulator module.')
  }
  return doc
}
