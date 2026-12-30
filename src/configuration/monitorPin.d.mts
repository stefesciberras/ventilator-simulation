import type { AlarmPin } from './alarmPin'
export function validMonitorPin<P extends 'anaesth' | 'icu'>(product: P, pin: unknown): pin is AlarmPin<P>
