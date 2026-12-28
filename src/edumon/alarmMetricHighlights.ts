import type { SharedAlarmMetricHighlightRule } from '../components/SharedAlarmMetricHighlight'

/**
 * EDUMON owns alarm semantics; the shared EDUSIM component owns presentation.
 * Keep only the mapping between EDUMON alarm labels and measured-value panels here.
 */
export const EDUMON_ALARM_METRIC_HIGHLIGHTS: readonly SharedAlarmMetricHighlightRule[] = [
  {
    selector: '.edumon-value-ecg',
    yellowLabels: ['LOW HEART RATE', 'HIGH HEART RATE'],
  },
  {
    selector: '.edumon-value-art',
    yellowLabels: ['HIGH ARTERIAL PRESSURE', 'HIGH ART SYS', 'HIGH ART DIA', 'LOW ART DIA'],
    redLabels: ['LOW ARTERIAL PRESSURE', 'LOW ART SYS'],
  },
  {
    selector: '.edumon-nibp-tile:not(.measuring)',
    yellowLabels: ['HIGH NIBP SYS', 'HIGH NIBP DIA', 'LOW NIBP DIA'],
    redLabels: ['LOW NIBP SYS'],
  },
  {
    selector: '.edumon-value-capnography',
    yellowLabels: ['HIGH EtCO₂', 'LOW RR', 'HIGH RR'],
    redLabels: ['LOW EtCO₂'],
  },
  {
    selector: '.edumon-temperature-container',
    yellowLabels: ['LOW TEMPERATURE', 'HIGH TEMPERATURE'],
  },
  {
    selector: '.edumon-value-spo2',
    yellowLabels: ['HIGH SpO₂'],
    redLabels: ['LOW SpO₂'],
  },
]
