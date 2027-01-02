// Shared by the browser and the room Worker. Never accept arbitrary action IDs.
export const waveforms = ['volume', 'co2', 'oesophagealPressure']
const monitor = { invasiveBloodPressure: false, bis: false, temperature: false, capnography: false }
const mv = { third: 'volume', fourth: null }
const exact = (value, keys) => !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

export function factoryDisplay() {
  const pair = profile => ({ instructor: { ...profile }, candidate: { ...profile } })
  return { anaesth: pair(monitor), mv: pair(mv), icu: pair(monitor) }
}

export function validDisplayProfile(product, value) {
  if (product === 'mv') return exact(value, ['third', 'fourth']) && waveforms.includes(value.third) &&
    (value.fourth === null || (waveforms.includes(value.fourth) && value.fourth !== value.third))
  return (product === 'anaesth' || product === 'icu') && exact(value, Object.keys(monitor)) &&
    Object.keys(monitor).every(key => typeof value[key] === 'boolean')
}

function validPair(product, pair) {
  return exact(pair, ['instructor', 'candidate']) && validDisplayProfile(product, pair.instructor) &&
    validDisplayProfile(product, pair.candidate)
}

export function validDisplay(value) {
  const products = ['anaesth', 'icu', 'mv']
  return exact(value, products) && products.every(product => validPair(product, value[product]))
}

export function validDisplayPin(product, pin) {
  return exact(pin, ['product', 'schemaVersion', 'revision', 'profiles']) && pin.product === product &&
    pin.schemaVersion === 1 && Number.isSafeInteger(pin.revision) && pin.revision > 0 && validPair(product, pin.profiles)
}

// A read-only screen has no independent settings or editing authority.
export function displayFor(pin, role, controllingRole) {
  const owner = role === 'slave' ? controllingRole : role
  if (owner !== 'instructor' && owner !== 'candidate') throw new Error('Display requires a controlling role')
  return { ...pin.profiles[owner] }
}
