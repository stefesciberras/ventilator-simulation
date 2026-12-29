import type { SharedAlarmMetricHighlightRule } from '../components/SharedAlarmMetricHighlight'

// Match the monitor's live alarm keys, not translated or retained banner text.
// Red takes precedence only within a panel that has several active conditions.
export const EDUMON_ALARM_METRIC_HIGHLIGHTS: readonly SharedAlarmMetricHighlightRule[] = [
  {
    selector: '.edumon-value-ecg',
    yellowKeys: ['heartRateLow', 'heartRateHigh'],
  },
  {
    selector: '.edumon-value-art',
    yellowKeys: ['mapHigh', 'systolicHigh', 'diastolicHigh', 'diastolicLow'],
    redKeys: ['mapLow', 'systolicLow'],
  },
  {
    selector: '.edumon-nibp-tile:not(.measuring)',
    yellowKeys: ['nibpMapHigh', 'nibpSYSHigh', 'nibpDIAHigh', 'nibpDIALow'],
    redKeys: ['nibpMapLow', 'nibpSYSLow'],
  },
  {
    selector: '.edumon-value-capnography',
    yellowKeys: ['etco2High', 'respiratoryRateLow', 'respiratoryRateHigh'],
    redKeys: ['etco2Low'],
  },
  {
    selector: '.edumon-temperature-container',
    yellowKeys: ['temperatureLow', 'temperatureHigh'],
  },
  {
    selector: '.edumon-value-spo2',
    yellowKeys: ['spo2High'],
    redKeys: ['spo2Low'],
  },
]
