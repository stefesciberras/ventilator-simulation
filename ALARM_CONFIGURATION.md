# Alarm configuration — v1.3.1.35

The proposed priorities below are for **simulator banner order only**. They are open for review and are not clinical recommendations. Edit [alarmConfig.json](src/alarms/alarmConfig.json) to change a `bannerPriority` (integer 1–10). The [typed adapter](src/alarms/alarmConfig.ts) validates the catalogue. The existing monitor limit adapter still derives its keys, slider ranges and defaults from the same data for the browser and worker.

The banner shows the highest-ranked visible active alarm. Equal ranks prefer critical over warning, then the most recent activation. Simultaneous ties retain the existing evaluation order tie-break. An active alarm always displaces a cleared one. With no active alarms, the most recently cleared eligible message remains subject to the existing retention and acknowledgement rules. Numeric rank does not change eligibility, escalation, sound or measurement highlights.

## MV

| Priority | Banner | Key | Existing severity | Existing default or condition |
| ---: | --- | --- | --- | --- |
| 10 | PRESSURE LIMIT | `pressureLimit` | critical | 40 cmH₂O |
| 10 | OXYGEN FAILURE | `oxygenFailure` | critical | Reserved, inactive |
| 9 | APNOEA | `apnea` | critical | 30 s since breath |
| 8 | LOW SpO₂ | `spo2Low` | critical | Fixed below 85% |
| 7 | HIGH PRESSURE | `pressure` | critical | 35 cmH₂O |
| 6 | LOW MINUTE VENTILATION | `minuteVentilationLow` | warning | 3 L/min |
| 6 | LOW RESPIRATORY RATE | `respiratoryRateLow` | warning | 10 /min |
| 5 | HIGH MINUTE VENTILATION | `minuteVentilationHigh` | warning | 12 L/min |
| 5 | LOW TIDAL VOLUME | `tidalVolumeLow` | warning | 250 mL |
| 5 | HIGH RESPIRATORY RATE | `respiratoryRateHigh` | warning | 25 /min |
| 4 | HIGH TIDAL VOLUME | `tidalVolumeHigh` | warning | 600 mL |

MV also retains the saved CO₂ bounds (30–50) in the limit object. They are not a new banner trigger. Reset restores all 11 stored fields; it does not enable oxygen failure or make the fixed SpO₂ threshold editable.

## Anaesth and ICU

| Priority | Banner | Key | Existing severity | Product |
| ---: | --- | --- | --- | --- |
| 10 | ASYSTOLE | `asystole` | critical | Anaesth + ICU |
| 10 | VENTRICULAR FIBRILLATION | `vf` | critical | Anaesth + ICU |
| 8 | LOW SpO₂ | `spo2Low` | critical | Anaesth + ICU |
| 8 | LOW EtCO₂ | `etco2Low` | critical | Anaesth |
| 7 | LOW ARTERIAL PRESSURE | `mapLow` | critical | Anaesth + ICU |
| 7 | LOW NIBP | `nibpMapLow` | critical | Anaesth + ICU |
| 7 | LOW ART SYS | `systolicLow` | critical | Anaesth |
| 7 | LOW NIBP SYS | `nibpSYSLow` | critical | Anaesth |
| 6 | LOW HEART RATE | `heartRateLow` | warning | Anaesth + ICU |
| 6 | HIGH EtCO₂ | `etco2High` | warning | Anaesth |
| 6 | LOW RR | `respiratoryRateLow` | warning | Anaesth |
| 5 | HIGH HEART RATE | `heartRateHigh` | warning | Anaesth + ICU |
| 5 | LOW ART DIA | `diastolicLow` | warning | Anaesth |
| 5 | LOW NIBP DIA | `nibpDIALow` | warning | Anaesth |
| 5 | HIGH RR | `respiratoryRateHigh` | warning | Anaesth |
| 4 | HIGH ARTERIAL PRESSURE | `mapHigh` | warning | Anaesth + ICU |
| 4 | HIGH NIBP | `nibpMapHigh` | warning | Anaesth + ICU |
| 4 | HIGH ART SYS | `systolicHigh` | warning | Anaesth |
| 4 | HIGH ART DIA | `diastolicHigh` | warning | Anaesth |
| 4 | HIGH NIBP SYS | `nibpSYSHigh` | warning | Anaesth |
| 4 | HIGH NIBP DIA | `nibpDIAHigh` | warning | Anaesth |
| 3 | LOW TEMPERATURE | `temperatureLow` | warning | Anaesth |
| 3 | HIGH TEMPERATURE | `temperatureHigh` | warning | Anaesth |
| 3 | LOW BIS | `bisLow` | warning | Anaesth V2 preview only |
| 3 | HIGH BIS | `bisHigh` | warning | Anaesth V2 preview only |
| 2 | HIGH SpO₂ | `spo2High` | warning | Anaesth + ICU |

The experimental V2 preview retains its own evaluation and silence authority. No BIS slider or new alarm has been added to the regular panels.

| Limit pair | Low | High | Unit | Panel |
| --- | ---: | ---: | --- | --- |
| Heart rate | 50 | 120 | bpm | Anaesth + ICU |
| SYS · ART / NIBP | 90 | 180 | mmHg | Anaesth |
| DIA · ART / NIBP | 50 | 100 | mmHg | Anaesth |
| MAP | 60 | 110 | mmHg | Anaesth + ICU |
| SpO₂ | 90 | 100 | % | Anaesth + ICU |
| EtCO₂ | 30 | 50 | mmHg | Anaesth |
| RR | 8 | 30 | /min | Anaesth |
| Temperature | 35.5 | 38 | °C | Anaesth |

## Reset and saved settings

- **Reset to defaults** applies one complete limit set through the same persistence and sharing path as a manual adjustment. It does not reset the patient, change displayed measurements, clear the silence timer or rewrite the configuration.
- Full Anaesth panels reset all eight pairs, including hidden tabs. ICU and legacy three-pair panels reset only HR, MAP and SpO₂. ART and NIBP use the same configured pressure limits.
- Simulation bulk reset is instructor-only. Linked Anaesth uses its existing shared limit revision. MV honours its existing **Share alarm settings** option. Individual candidate slider permissions are unchanged.
- Classroom (Teaching) settings are local, including when a legacy room carries a sharing flag. Standalone and Remote retain local settings. The ordinary silence button is local; the separate, explicit MV instructor mute policy remains available in shared Simulation.
- No storage keys or wire fields changed. Existing valid saved limits take precedence over defaults until reset. Numeric priorities are not transmitted as patient settings.

## Automated checks

`npm run build` includes the alarm display and settings regressions, TypeScript, production bundling and offline shell verification. The tests cover ranking, ties, hidden measurements, retained messages, independent highlights, reset scope, permissions, saved profiles, shared reset revisions and recovery.
