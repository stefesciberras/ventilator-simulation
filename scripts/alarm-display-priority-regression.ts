import { selectDisplayedAlarmKey } from '../src/alarms/alarmDisplayPriority'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Alarm display priority regression: ${message}`)
}

const evaluations = [
  { key: 'spo2Low', active: true, priority: 'critical' as const },
  { key: 'tidalVolumeHigh', active: true, priority: 'warning' as const },
]

const lowSpo2ThenHighVt = {
  spo2Low: { activeSince: 1_000, resolvedAt: null },
  tidalVolumeHigh: { activeSince: 2_000, resolvedAt: null },
}

assert(
  selectDisplayedAlarmKey(evaluations, lowSpo2ThenHighVt, new Set(['spo2Low', 'tidalVolumeHigh'])) === 'spo2Low',
  'a newer HIGH TIDAL VOLUME warning must not overwrite an active critical LOW SpO2 alarm',
)

const warningsOnly = [
  { key: 'minuteVentilationHigh', active: true, priority: 'warning' as const },
  { key: 'tidalVolumeHigh', active: true, priority: 'warning' as const },
]
assert(
  selectDisplayedAlarmKey(
    warningsOnly,
    {
      minuteVentilationHigh: { activeSince: 1_000, resolvedAt: null },
      tidalVolumeHigh: { activeSince: 2_000, resolvedAt: null },
    },
    new Set(['minuteVentilationHigh', 'tidalVolumeHigh']),
  ) === 'tidalVolumeHigh',
  'without a critical alarm, the latest active warning must be shown',
)

const twoCritical = [
  { key: 'spo2Low', active: true, priority: 'critical' as const },
  { key: 'pressureLimit', active: true, priority: 'critical' as const },
  { key: 'tidalVolumeHigh', active: true, priority: 'warning' as const },
]
assert(
  selectDisplayedAlarmKey(
    twoCritical,
    {
      spo2Low: { activeSince: 1_000, resolvedAt: null },
      pressureLimit: { activeSince: 3_000, resolvedAt: null },
      tidalVolumeHigh: { activeSince: 4_000, resolvedAt: null },
    },
    new Set(['spo2Low', 'pressureLimit', 'tidalVolumeHigh']),
  ) === 'pressureLimit',
  'when several critical alarms are active, the latest critical alarm must be shown',
)

const resolvedCritical = [
  { key: 'spo2Low', active: false, priority: 'critical' as const },
  { key: 'tidalVolumeHigh', active: true, priority: 'warning' as const },
]
assert(
  selectDisplayedAlarmKey(
    resolvedCritical,
    {
      spo2Low: { activeSince: 1_000, resolvedAt: 2_000 },
      tidalVolumeHigh: { activeSince: 3_000, resolvedAt: null },
    },
    new Set(['spo2Low', 'tidalVolumeHigh']),
  ) === 'tidalVolumeHigh',
  'a resolved critical alarm must not indefinitely block a newer active warning',
)

const latestResolved = [
  { key: 'first', active: false, priority: 'warning' as const },
  { key: 'second', active: false, priority: 'warning' as const },
]
assert(
  selectDisplayedAlarmKey(
    latestResolved,
    {
      first: { activeSince: 1_000, resolvedAt: 2_000 },
      second: { activeSince: 1_500, resolvedAt: 2_500 },
    },
    new Set(['first', 'second']),
  ) === 'second',
  'when only retained resolved alarms are visible, the latest resolved alarm must be shown',
)

for (const priority of ['critical', 'warning'] as const) {
  const events = [
    { key: 'first', priority, active: false },
    { key: 'second', active: true }, // MV warnings default to warning priority
  ]
  const times = {
    first: { activeSince: 1_000, resolvedAt: 3_000 },
    second: { activeSince: 2_000, resolvedAt: null },
  }
  const both = new Set(['first', 'second'])
  assert(selectDisplayedAlarmKey(events, times, both) === 'second',
    'a newly cleared ' + priority + ' must not obscure an active warning')
  assert(selectDisplayedAlarmKey([{ ...events[0], active: true }, events[1]], times, both) ===
    (priority === 'critical' ? 'first' : 'second'), 'reactivation must not reuse the previous clearance time')
  assert(selectDisplayedAlarmKey([events[0], { ...events[1], visible: false }], times, both) === 'first',
    'a hidden measurement cannot displace a retained message')
}
assert(selectDisplayedAlarmKey(warningsOnly, {}, new Set()) === null, 'no visible alarms means no banner')

import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { SharedAlarmBanner } from '../src/alarms/SharedAlarmBanner'
import { useSharedAlarmController, type SharedAlarmEvaluation } from '../src/alarms/useSharedAlarmController'
import { SharedAlarmMetricHighlight } from '../src/components/SharedAlarmMetricHighlight'
import { EDUMON_ALARM_METRIC_HIGHLIGHTS } from '../src/edumon/alarmMetricHighlights'

function Monitor({ role, alarms }: { role: 'standalone' | 'instructor' | 'candidate'; alarms: SharedAlarmEvaluation[] }) {
  const controller = useSharedAlarmController({
    role, sessionId: null, audible: false, evaluations: alarms,
    policy: { syncAlarms: false, candidateCanEditAlarms: true, alarmsSilent: false },
  })
  return h('main', { 'data-active-alarm-keys': controller.activeKeys.join(' ') },
    h(SharedAlarmBanner, controller),
    h(SharedAlarmMetricHighlight, { rules: EDUMON_ALARM_METRIC_HIGHLIGHTS }),
    h('div', { className: 'edumon-value-ecg' }),
    h('div', { className: 'edumon-value-spo2' }),
    h('div', { className: 'edumon-value-art' }),
    h('div', { className: 'edumon-nibp-tile' }),
    h('div', { className: controller.needsAttention('tidalVolumeHigh') ? 'vt metric-alarm-yellow' : 'vt' }),
  )
}

Object.assign(window, { async checkAlarmDisplay() {
  const root = createRoot(document.querySelector('#root')!)
  let now = 1000
  Date.now = () => now
  const frames = new Set<FrameRequestCallback>()
  window.requestAnimationFrame = fn => { frames.add(fn); return frames.size }
  const highlight = (selector: string, colour: 'red' | 'yellow' | null) => {
    const classes = document.querySelector(selector)!.classList
    for (const level of ['red', 'yellow']) {
      assert(classes.contains('edusim-alarm-value-' + level) === (colour === level), selector + ' expected ' + colour)
    }
  }
  for (const role of ['standalone', 'instructor', 'candidate'] as const) {
    const show = async (alarms: SharedAlarmEvaluation[], expected: string) => {
      now += 1000
      await act(async () => { root.render(h(Monitor, { key: role, role, alarms })) })
      for (const fn of frames) fn(now)
      frames.clear()
      assert(document.querySelector('.alarm-banner strong')?.textContent === expected, role + ' expected ' + expected)
    }
    const spo2 = { key: 'spo2Low', label: 'LOW SpO₂', active: true, priority: 'critical' as const }
    const hr = { key: 'heartRateLow', label: 'LOW HEART RATE', active: true }
    const vt = { key: 'tidalVolumeHigh', label: 'HIGH TIDAL VOLUME', active: true }
    await show([spo2, { ...hr, active: false }], spo2.label)
    highlight('.edumon-value-ecg', null)
    await show([spo2, hr], spo2.label)
    highlight('.edumon-value-ecg', 'yellow')
    highlight('.edumon-value-spo2', 'red')
    await show([{ ...spo2, active: false }, hr], hr.label)
    highlight('.edumon-value-spo2', null)
    highlight('.edumon-value-ecg', 'yellow')
    await show([hr, vt], vt.label)
    highlight('.vt', 'yellow')
    await show([hr, { ...vt, active: false }], hr.label)
    highlight('.vt', null)
    await show([{ ...hr, active: false }, { ...vt, active: false }], hr.label)
    highlight('.edumon-value-ecg', null)
    const art = { key: 'diastolicLow', label: 'LOW ART DIA', active: true }
    const map = { key: 'mapLow', label: 'LOW ARTERIAL PRESSURE', active: true, priority: 'critical' as const }
    const cuff = { key: 'nibpMapHigh', label: 'HIGH NIBP', active: true }
    await show([art, map, cuff], map.label)
    highlight('.edumon-value-art', 'red')
    highlight('.edumon-nibp-tile', 'yellow')
    await show([art, { ...map, eligible: false }, cuff], cuff.label)
    highlight('.edumon-value-art', 'yellow')
  }
  await act(async () => { root.unmount() })
  console.log('Alarm display: active priority, retained messages, independent highlights and visibility passed')
} })
