export interface AlarmLimitPlacement {
  platforms?: readonly string[]
  tabs?: readonly string[]
  anyOf?: readonly string[]
}

const tabOrder = ['Main', 'CVS', 'Resp', 'Anaesth', 'Temp']

/** The same definition may be referenced in several tabs; it still has only one pair of keys. */
export function alarmLimitTabs<T extends AlarmLimitPlacement>(
  definitions: readonly T[], platform: string, displayed: readonly string[],
) {
  const groups = new Map<string, T[]>()
  for (const definition of definitions) {
    if (definition.platforms && !definition.platforms.includes(platform)) continue
    if (definition.anyOf && !definition.anyOf.some(id => displayed.includes(id))) continue
    for (const tab of definition.tabs ?? ['Main']) {
      const group = groups.get(tab) ?? []
      group.push(definition)
      groups.set(tab, group)
    }
  }
  return [...new Set([...tabOrder, ...groups.keys()])]
    .filter(tab => groups.has(tab))
    .map(tab => ({ tab, definitions: groups.get(tab)! }))
}
