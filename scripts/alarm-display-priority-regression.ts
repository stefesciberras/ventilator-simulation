import { sharesAlarmLimits, alarmResetLocked } from '../src/alarms/alarmSessionPolicy'
import { selectDisplayedAlarmKey } from '../src/alarms/alarmDisplayPriority'
import { definitions, monitorAlarms, mvAlarms, mvDefaults } from '../src/alarms/alarmConfig'
import { AlarmLimitActions } from '../src/alarms/SharedAlarmLimits'
import { EdumonAlarmLimitsDialog } from '../src/edumon/EdumonAlarmLimitsDialog'
import { edumonAlarmLimits, legacyAlarmLimits } from '../src/edumon/alarmLimits.mjs'

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Alarm display priority regression: ${message}`)
}

for (const mode of ['standalone', 'teaching', 'classroom', 'remote', 'simulation']) {
  const simulation = mode === 'simulation'
  assert(sharesAlarmLimits(mode, true) === simulation, mode + ' alarm sharing')
  assert(!sharesAlarmLimits(mode, false), mode + ' must respect unshared MV settings')
  assert(alarmResetLocked('candidate', mode) === simulation, mode + ' candidate reset')
  assert(!alarmResetLocked('instructor', mode), mode + ' instructor reset')
}
for (const bannerPriority of [0, 11, 1.5, NaN]) {
  let rejected = false
  try { definitions({ test: { label: 'Test', priority: 'warning', bannerPriority } }) }
  catch (error) { rejected = error instanceof RangeError }
  assert(rejected, 'invalid priority must be rejected: ' + bannerPriority)
}
assert(JSON.stringify(mvDefaults) === JSON.stringify({
  pressureLimit: 40, apneaTime: 30, peakPressure: 35, co2Min: 30, co2Max: 50,
  minuteVentilationMin: 3, minuteVentilationMax: 12, tidalVolumeMin: 250, tidalVolumeMax: 600,
  respiratoryRateMin: 10, respiratoryRateMax: 25,
}), 'MV defaults must match the existing saved settings schema')
const evaluations = [
  { key: 'spo2Low', active: true, priority: 'critical' as const },
  { key: 'tidalVolumeHigh', active: true, priority: 'warning' as const },
]

const lowSpo2ThenHighVt = {
  spo2Low: { activeSince: 1_000, resolvedAt: null },
  tidalVolumeHigh: { activeSince: 2_000, resolvedAt: null },
}
const visible = new Set(['spo2Low', 'tidalVolumeHigh'])
const ranked = (first: number, second: number) => selectDisplayedAlarmKey([
  { ...evaluations[0], bannerPriority: first },
  { ...evaluations[1], bannerPriority: second },
], lowSpo2ThenHighVt, visible)
assert(ranked(9, 10) === 'tidalVolumeHigh', 'numeric priority must precede severity')
assert(ranked(10, 10) === 'spo2Low', 'severity must break a numeric tie before recency')
assert(ranked(10, 1) === 'spo2Low', 'newer low priority must not displace priority 10')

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
    policy: { syncAlarms: role !== 'standalone', candidateCanEditAlarms: false, alarmsSilent: false },
  })
  return h('main', { 'data-active-alarm-keys': controller.activeKeys.join(' ') },
    h(SharedAlarmBanner, controller),
    h('button', { onClick: () => controller.silenceFor(120_000) }, 'Silence'),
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
    const high = { ...mvAlarms.pressureLimit, active: true }
    const low = { ...mvAlarms.spo2Low, active: true }
    await show([high, low], high.label)
    await show([high, low, { ...mvAlarms.apnea, active: true }], high.label)
    highlight('.edumon-value-spo2', 'red')
    await show([{ ...high, active: false }, low], low.label)
    await show([{ ...high, active: false }, { ...low, active: false }], low.label)
    const vf = { ...monitorAlarms.vf, active: true }
    const asystole = { ...monitorAlarms.asystole, active: true }
    await show([asystole, { ...vf, active: false }], asystole.label)
    await show([asystole, vf], vf.label)
    await show([asystole, { ...vf, active: false }], asystole.label)
  }
  const pair = () => h('div', null, ...(['instructor', 'candidate'] as const).map(role =>
    h(Monitor, { key: role, role, alarms: [{ ...monitorAlarms.spo2Low, active: true }] })))
  await act(async () => root.render(pair()))
  const panels = document.querySelectorAll('main')
  for (const [index, panel] of panels.entries()) {
    await act(async () => panel.querySelector('button')!.click())
    assert(panel.querySelector('.alarm-banner span'), 'local silence should work for both roles')
    if (index === 0) assert(!panels[1].querySelector('.alarm-banner span'), 'instructor silence must not mute the candidate')
  }
  const saved = { ...edumonAlarmLimits.defaults, heartRateLow: 45, temperatureHigh: 40, etco2Low: 35 }
  for (const product of ['anaesth', 'icu'] as const) {
    const placement = product === 'anaesth' ? { platform: product, measurements: ['heart-rate' as const] } : undefined
    const defaults = { ...edumonAlarmLimits.defaults, heartRateLow: 52, temperatureHigh: 39 }
    for (const resetDisabled of [true, false]) {
      const updates: typeof saved[] = []
      await act(async () => root.render(h(EdumonAlarmLimitsDialog, {
        open: true, limits: saved, defaults, placement, resetDisabled, onClose: () => {},
        onChange: values => updates.push(values),
      })))
      const reset = document.querySelector<HTMLButtonElement>('.alarm-limit-actions button')!
      assert(reset.textContent === 'Reset to defaults' && reset.disabled === resetDisabled, product + ' reset permissions')
      await act(async () => reset.click())
      const expected = product === 'anaesth' ? defaults : { ...saved, ...legacyAlarmLimits.restore(defaults) }
      assert(updates.length === (resetDisabled ? 0 : 1), product + ' reset must be blocked or atomic')
      if (!resetDisabled) assert(edumonAlarmLimits.same(updates[0], expected), product + ' reset scope')
    }
  }
  let mv = { ...mvDefaults, pressureLimit: 45, co2Min: 35 }
  await act(async () => root.render(h(AlarmLimitActions, {
    onReset: () => { mv = { ...mvDefaults } }, resetDisabled: false, onClose: () => {},
  })))
  await act(async () => document.querySelector<HTMLButtonElement>('.alarm-limit-actions button')!.click())
  assert(JSON.stringify(mv) === JSON.stringify(mvDefaults), 'MV reset must restore the complete limit object')
  await act(async () => { root.unmount() })
  console.log('Alarm display: active priority, retained messages, independent highlights and visibility passed')
} })
