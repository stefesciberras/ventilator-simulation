# Anaesth Simulation synchronisation matrix

**v1.3.1.50 · 31 December 2026** — [Candidate display commands](SESSION_ARCHITECTURE_V3.md#13150--one-way-candidate-display-commands) add an instructor-only Show/Hide action for each of the four extra monitors in linked Anaesth Simulation. The existing local buttons remain independent. No candidate visibility is sent back.

**Step 8G · 30 December 2026 · v1.3.1.46** — [Active transition recovery](SESSION_ARCHITECTURE_V3.md#13146--step-8g-recover-a-transition-before-the-first-samples). Targets and ramp origins travel together; measured values are computed locally.

| Product | Standalone | Simulation | Classroom | Remote |
|---|---|---|---|---|
| Anaesth / ITU | Product and tab checkpoint before sampling | Existing authoritative snapshot and simulation clock where connected; no local override | Local rehearsal or learner scope, not a shared physiological state | Accepted assignment and stage only |
| MV | Local ramp projected into the initial integration window | Existing room checkpoint and generation check; shared preparation at acceptance | Existing learner or stage scope | Existing assignment checkpoint |

No new mode, authority, control or broadcast. Live Classroom is not available; the tests exercise rehearsal and assignment contracts instead.

**Step 8F · 30 December 2026 · v1.3.1.45** — [Patient depth](SESSION_ARCHITECTURE_V3.md#13145--step-8f-patient-depth-recovery) is a physiological input, not a local display preference. Drug-adjusted depth remains derived.

| Product | Standalone | Simulation | Classroom | Remote |
|---|---|---|---|---|
| Anaesth | Tab, product, accepted stage if applicable | Instructor patient snapshot for both roles | Local learner, session, role and stage; existing clock | Verified assignment, learner and stage |
| ITU | Same shared patient field; no manual slider | Shared patient contract; no ITU V3 launcher | Same learner contract | Same assignment contract |
| MV | Not applicable | Not applicable | Not applicable | Not applicable |

**Step 8E · 30 December 2026 · v1.3.1.44** — [Visibility recovery](SESSION_ARCHITECTURE_V3.md#13144--step-8e-local-monitor-visibility) is local for BIS, Inv BP, Temp and EtCO₂. This does not synchronise measurements or alarm limits.

| Product | Standalone | Simulation | Classroom | Remote |
|---|---|---|---|---|
| Anaesth | Same tab, product | Room, role and generation | Session, learner, role and accepted stage | Verified assignment, learner and stage |
| ITU | Same tab, product | Shared contract; no ITU V3 launcher | Same local learner contract | Same local assignment contract |
| MV | Unchanged | Unchanged | Unchanged | Unchanged |

The local checkpoint is separate from BIS numerical recovery. Classroom coverage is local rehearsal and scope checks, not a live class. The existing scenario and reset rules still apply.

**Step 8D · 30 December 2026 · v1.3.1.42** — [BIS numerical recovery](BIS_RECOVERY.md) uses one owner and validator. Only the source and scope vary. The table distinguishes mounted paths from contracts for future teaching routes.

| Product | Standalone | Simulation | Classroom | Remote |
|---|---|---|---|---|
| Anaesth | Local tab | V3 instructor checkpoint and per-role tab | Independent learner, accepted stage | Assignment, learner and stage |
| ITU | Same local tab contract | Shared contract; no ITU V3 launcher yet | Same independent learner contract | Same assignment contract |
| MV | N/A | N/A | N/A | N/A |

Classroom coverage is local rehearsal and scope validation. Remote is same-tab recovery, not cross-device assignment synchronisation. Neither changes lesson clock or clinical authority.

**Step 8B · 29 December 2026 · v1.3.1.38** — A transient transition is distinct from the selected duration and the target. Restore the original start and apply the existing interpolation at the appropriate simulation time.

| Product / path | Gradual inputs | Owner and recovery |
|---|---|---|
| Anaesth Simulation V3 | HR, rhythm, SYS, DIA, SpO₂ ceiling, perfusion | Instructor snapshot plus existing clock; no candidate writes. Reset clears the origin. |
| Anaesth Standalone and learner-local controls | Same manual patient inputs; temperature retains its existing handling | Local pagehide checkpoint, not a room setting. |
| Anaesth authored scenarios | Selected numeric registry paths, including temperature, respiratory/gas settings and derived depth/ventilation effects where authored | Stage origin, mask and per-variable policies. Immediate and discrete fields stay immediate. |
| MV Simulation | Patient profile and physiological settings, including mechanics, effort and gas exchange; sex switches at midpoint | Instructor origin in existing shared settings, relative to scenario time. No change to device commands. |
| MV Standalone and learner-local controls | Manual patient changes | Local pagehide checkpoint. |
| MV authored scenarios | Selected numeric patient and ventilator variables | Stage clock, original inputs and per-field overrides; retain the existing immediate initial stage. |
| Classroom rehearsal / live Teaching | Product-specific local progression | Rehearsal is local. Live Teaching uses the lesson clock separately from learner stage progression. |
| Remote | Product-specific authored stages and manual edits | Assignment- and tab-scoped recovery. No instructor pulse. |
| ICU / future ITU | Existing Edumon monitor and scenario paths only | Reuse the contract with product validators and a local clock. No new ITU session or engine. |

**Instructor clock · 29 December 2026 · v1.3.1.34** — Anaesth and MV share a time policy. Existing live Teaching is the basis for future Classroom; the rehearsal launcher does not open a shared room.

| Context | Time authority | Disconnection / refresh |
|---|---|---|
| Anaesth V3 Simulation | Instructor elapsed time, pause and speed; local advancement | Hold on disconnect. Restore the last accepted time and reconcile to the fresh instructor reference. |
| MV Simulation | Instructor scenario clock, pause and speed; local fixed steps | Reconcile on existing snapshots; cloud recovery needs the optional session clock migration. |
| Live Teaching (Classroom preparation) | Instructor lesson clock, pause and speed | Hold only the disconnected follower. Keep the learner's own stage time separate. |
| Standalone, Remote, Classroom rehearsal | Local | No shared clock. Existing recovery remains in effect. |

**Anaesth Patient targets · 28 December 2026 · v1.3.1.33** — HR, SYS, DIA, SpO₂ ceiling, peripheral perfusion and temperature show the selected values. Only the instructor edits these targets in linked Simulation. The existing snapshot carries the targets, not the measured readings. Classroom rehearsal, Remote assignments and Standalone keep their targets local.

**Anaesth Session Log · 28 December 2026 · v1.3.1.31** — The instructor sees accepted clinical actions and limit changes from either role, plus acknowledged settings changes. Display, local history and clearing stay local. The candidate has no Teaching or Session Log access. No new synchronisation fields.

**Anaesth alarm limit logging · 28 December 2026 · v1.3.1.30** — Both roles edit limits as before. The instructor publish records accepted adjustments once for the monitors’ local log stores. Each monitor keeps its own log cursor and clear action. Only accepted limit history is shared, never alarm activation, silencing or other local alarm states.

**Anaesth temperature alarms · 28 December 2026 · v1.3.1.29** — Both roles edit the temperature limits. The instructor commits the complete pair. Each monitor controls its own Temp visibility, selected tab, warning and silence.

**Anaesth respiratory alarms · 28 December 2026 · v1.3.1.28** — EtCO₂ and RR join the five existing pairs. Both monitors edit the limits. Capnography visibility, evaluation, silencing and tab selection remain local.

**Anaesth pressure alarms · 28 December 2026 · v1.3.1.25** — Both roles edit HR, SYS, DIA, MAP and SpO₂ limits. The instructor commits each pair; independent edits coexist in either arrival order. Only the limits and their revision are shared. Tabs and alarm lifecycle remain local. The last completed cuff uses its original pressure limits after same-tab refresh.

**Step 7B · 28 December 2026 · v1.3.1.24** — Only the instructor can pause or resume. Either monitor can freeze its own traces without stopping the simulation. The candidate still pauses on disconnection and follows the instructor on recovery.

**Step 7 · 28 December 2026 · v1.3.1.23** — Instructor refresh now restores the same four local visibility switches as candidate refresh. Each role keeps its own choices in the same tab, room and reset generation. No shared visibility or change to BIS measurements.

**Step 6 · 28 December 2026 · v1.3.1.22** — Only the HR, MAP and SpO₂ alarm limits are shared. The instructor publishes accepted pairs; both monitors restore them on refresh. Silence, acknowledgement, sounds and alarm evaluation remain local.

**Step 5c · 27 December 2026 · v1.3.1.21** — The candidate sends TOF activation and the completed measurement to the instructor only. The instructor sees a two-second amber border. Both roles restore their last displayed reading after refresh without repeating the measurement.

**Step 5b · 27 December 2026 · v1.3.1.20** — NIBP intervals use simulation time. STAT and a hold anywhere on the tile preserve the next automatic deadline. The cuff still runs for eight real seconds.

**Step 5b · 27 December 2026 · v1.3.1.19** — NIBP commands from either role use a separate room revision. The instructor supplies the reading; both display the same cuff, completed result and countdown. The V3 candidate follows speed without editing it. Physical checks remain with the user.

**BIS recovery and display · 27 December 2026 · v1.3.1.18** — Linked roles recover their local BIS sample or use the instructor checkpoint on initial negotiation. When neither exists, use the effective depth. Display selection and trend history remain local. The right-hand readings use the same grid tracks as the traces.

**Candidate transitions and BIS recovery · 26 December 2026 · v1.3.1.17 (untested)** — Linked monitors interpolate from the previous value using the shared target and duration. A candidate refresh uses the local BIS sample for the same room and reset generation, or the effective depth if no sample exists. No shared timeline or history recovery is added.

**Targeted Step 4b and refresh fixes · 26 December 2026 · v1.3.1.16** — Instructor HR shows the target. Bronchospasm feeds the capnogram and volume-mode pressure display. Candidate monitor selections and latest BIS survive a same-tab refresh in the same room and reset generation. Shared visibility and full recovery remain separate work.

**FiSevo only · 26 December 2026 · v1.3.1.15** — The candidate footer now requests the same setpoint as the instructor. Only a confirmed snapshot drives local gas kinetics. The remaining rows retain their previous scope.

**Step 3 · 26 December 2026 · v1.3.1.14 (untested branch)** — Based on [v1.3.1.13](https://github.com/stefesciberras/ventilator-simulation/tree/cc2d969c11e675b28794b83af53bcc069d7289db). The clinical rows below describe the proposed implementation, not verified or deployed behaviour. No automated or physical tests, build or preview were run. Other sections retain the earlier audit unless updated here.

**Step 2 · 26 December 2026 · v1.3.1.13** — Transport implemented for inert test probes only. The Step 1 control inventory was the baseline for that release. No clinical control has changed its direction or availability.

**Step 1 · 26 December 2026 · v1.3.1.12** · [Audited main](https://github.com/stefesciberras/ventilator-simulation/tree/5829b90067a0810bbee874a65cf0024393ece8d6) · [Architecture](SESSION_ARCHITECTURE_V3.md) · [Release history](LOPPJUSIM_CHANGELOG.md)

This is a source audit, not a live two-device test. It covers the online Anaesth Simulation lobby, monitor, Controls panel, portals, shared hardware, contextual menus and conditional scenario controls. It does not audit the separate Studio/editor screens, MV, ICU, Classroom, Remote or the experimental V2 preview as if they were V3. The live Supabase catalogue and saved patient profiles were not read. Dynamic rows are covered by definition and handler, not by guessing the current database contents.

## What to preserve

- [AGENTS.md](AGENTS.md) fixes the GUI reference at v1.3.1.00 (d7a63fc). The latest approved exceptions are the Actions-only candidate tabs and no profile strip (1.3.1.11), plus direct reusable invitations (1.3.1.12). Keep the original single ventilator bar, desktop workspace and mobile Display/Controls navigation. Do not revive the temporary locks from 1.3.1.09.
- The [baseline build](https://github.com/stefesciberras/ventilator-simulation/actions/runs/51924471663) passed. The ten latest main commits cover #496–#505: Teaching join deduplication, monitor connection/recovery, instructor verification and signing keys, ventilator relay, GUI restoration, visibility and reusable entry. The only open PR at audit time, [#364](https://github.com/stefesciberras/ventilator-simulation/pull/364), concerns the manual scenario trigger modal; it is not part of this work.
- V3 uses same-origin HTTP POSTs to the Worker and a serialised Durable Object per verified Anaesth instructor. Both browsers run the existing local engine. The room holds settings and an intervention journal with a compact checkpoint, not a clinical engine. A common Wi-Fi network does not change this path. No V2 WebSocket, LAN, WebRTC or offline migration is required.
- The candidate follows a single active claim. Reopening the link supersedes the earlier claimant, without extending the two-hour lifetime. The existing tab can recover a claim after 45 seconds of presence loss if nobody replaced it. The live monitor lease is 8 seconds. A new instructor attachment fences the old writer. Keep the invitation revision, writer identity, settings sequence and future reset generation distinct.
- The normal monitor loop polls after 700 ms (150 ms while clinical work is pending), times out after 3.5 s and retries transient failures after 1.5 s. A follower pauses when the instructor is unavailable; an instructor is not automatically paused. A fresh linked monitor restores settings and the clinical checkpoint, not the entire engine. Never infer a dose from a change in HR or a successful link.

## How to read the matrix

Availability is the **current code path**, not a new permission decision. **Yes\** means present in the ordinary connected role, **No** means absent/hidden, **Auth\** means account-dependent, **Cond\** means conditional on mode, definition, a running scenario or another prerequisite. **Yes\*** means the shared control appears reachable because its gate uses the legacy Teaching role; check actual browser visibility during the user's test. The V3 candidate is not automatically a Teaching candidate. No visibility or lock change is proposed here.

**Read** is a readout, **Indirect** is a side effect rather than an independent control. **Current** describes the route in source. **Target** is a proposal, not implementation: **I→C** instructor publishes; **C→I→C** candidate requests, instructor decides, both consume the result; **Both** means either may originate using that authority path; **Local** means no patient/session transmission. **Both†** means only if already permitted by the relevant definition or policy. The final column identifies the implementation dependency and recovery rule. A persistent setting is restored, a command is applied once, and a local preference is never replayed as a clinical operation.

Source keys in the tables refer to these entry points:

- [App](src/edumon/EdumonApp.tsx) = EdumonMonitor; [Panel](src/edumon/EdumonWorkspacePanel.tsx) = EdumonWorkspacePanel; [Tabs](src/components/SimulationControlFramework.tsx) = SimulationControlFramework; [Bar](src/edumon/EdumonTopBar.tsx) = EdumonTopBar / [SimulationTopBar](src/components/SimulationTopBar.tsx); [Shell](src/components/SimulationWorkspaceShell.tsx) = SimulationWorkspaceShell.
- [Link](src/session-management/useAnaesthConnection.ts) = connectAnaesth; [Schema](src/session-management/anaesthSnapshot.mjs) = validSnapshot, validSetting, settingValue; [Gateway](worker/sessionV3Gateway.ts) = sessionV3Gateway; [Room](worker/sessionV3Room.mjs) = SessionV3Room; [Lobby](src/session-management/SimulationLobby.tsx) = InstructorLobby / CandidateLobby; [Entry](src/session-management/simulationRoom.ts) = joinInvitation / monitorLink.
- [Vent](src/edumon/EdumonVentilatorControl.tsx) = EdumonVentilatorControl; [Slider](src/components/InteractiveSettingControls.tsx) = InteractiveSettingControls; [Gas](src/edumon/EdumonAnaGasControl.tsx) = EdumonAnaGasControl; [Cuff](src/edumon/EdumonNibpControl.tsx) = EdumonNibpControl.
- [Actions](src/edumon/EdumonActionsPanel.tsx) = EdumonActionsPanel / EdumonActionButton; [Runtime](src/edusim/actions/ActionRuntime.ts) = ActionRuntime; [Library](src/edumon/actionLibrary.ts) = EdusimActionDefinition / listEdusimActions; [Displays](src/edumon/monitorDisplayActions.ts) = monitorDisplayActions; [Hardware](src/components/SimulationHardwareControls.tsx) = SimulationHardwareControls.
- [Teaching](src/teaching/session/useProductTeachingSession.ts) = useProductTeachingSession; [Scenario](src/teaching/scenario/SharedScenarioRuntimePanel.tsx) = SharedScenarioRuntimePanel; [Alarm](src/alarms/useSharedAlarmController.ts) = useSharedAlarmController; [Limits](src/edumon/EdumonAlarmLimitsDialog.tsx) = EdumonAlarmLimitsDialog.

## 1. Entry, lifecycle and workspace

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Instructor sign in, reset password, account, sign out | AccountLauncher / InstructorAccountAuth | Supabase Auth | Yes | Auth | Verified host actions; account menu separate | Local identity | Auth | Verify on start/resume/attach/replace/end; never forward credentials |
| Select mode, simulator, open without room | SessionLauncher | URL / LiveSetup | Yes | No | Local preparation | Local | Navigation | Standalone remains independent |
| Start session / resume existing | Lobby | Room.session and expires | Auth | No | Working | I→Room | Lifecycle | Resume does not create another room or extend expiry |
| QR, link selection, copy link | Lobby / Entry | Room.ticket and Lobby copy state | Yes | No | Working | I→C invitation | Lifecycle | Reuse until expiry, replacement or end; copy feedback stays local |
| Open link / scan / direct entry | Lobby / Entry | Room.candidate, tab sessionStorage | No | Yes | Working, no name | C→Room | Lifecycle | Keep claim only after join; legacy six-character name prompt is unrelated |
| Open connected monitor / return to Lobby | Lobby / App | Entry.monitorLink | Yes | Yes | Working | Local navigation | Lifecycle | Reuse same role and connection context, not a new clinical run |
| Retry, presence, refresh, rejoin | Lobby / Link | Room leases and reconnectClaim | Yes | Yes | Settings and scoped display commands | Both | Lifecycle | Latest claim wins; reattach fences old writer; no automatic intervention replay |
| Leave session | CandidateLobby | Room.candidate | No | Yes | Working | C→Room | Lifecycle | Clear claim and pending requests, not invitation or accepted patient state |
| Replace invitation / cancel | InstructorLobby | Room.revision / confirmation | Yes | No | Working | I→Room | Lifecycle | Revoke old ticket and claims; preserve session and settings; cancel local |
| End session / cancel | InstructorLobby | Room / confirmation | Yes | No | Working | I→Room | Lifecycle | Delete room and invalidate all traffic; no deferred retries |
| Plan, add, select or remove displays | SimulationSetup | Page preparation | Yes | No | Planning only | Local | Preference | No display joins or candidate slot consumption; defer Step 10 |
| Display / Controls buttons and swipe, responsive layout | Shell | Page and viewport | Yes | Yes | Local | Local | Navigation | Keep one strip; no forced page change. Anaesth Monitor/Instructor selector is disabled for both |
| Actions / Patient / Physio / Teaching tab selection | Panel / Tabs | Panel.tab and actionsOnly | Yes | Actions only | Local | Local | Navigation | Reapply role projection on entry; do not mirror selected tab |
| Menu, back, Sessions, status, Lobby | LoppjuSimPlatformMenu / App | Menu, topPanel and Link | Yes | Yes | Local UI and room status | Local | Navigation | V3 panel replaces legacy join controls. Do not start a parallel Teaching session |
| Account, settings, Studio, scenarios, drug/event library, Register | LoppjuSimPlatformMenu / InstructorSettingsController | Auth, menu and local configuration | Auth | Cond\* | Legacy role; Register disabled | Local | Navigation / configuration | Preserve existing gates; no session credentials or settings replication |
| About, screen wake lock, clear local logs | SimulationAboutDialog | useScreenWakeLock / local logs | Yes | Yes | Local | Local | Preference | Never clear the other device or room receipts |
| Monitor/session diagnostics, copy, publish | SimulationDiagnosticsMenu / App | Diagnostic snapshot and diagnostic service | Yes | Yes | Not V3 sync | Local | Diagnostic | Do not transport claim, writer, ticket or bearer tokens in diagnostics |
| Continue / start new recovered session | Bar | Legacy instructor recovery UI | Cond | No | Not the V3 resume route | Local | Lifecycle | Keep legacy recovery separate; V3 disables discovery on linked entry |

## 2. Clock, patient and physiology

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Pause / resume | Bar | App.simulationPaused | Yes | Read | I→C | I→C | Persistent | Candidate control disabled. Disconnect pauses the follower; a fresh snapshot restores the instructor state. |
| Speed 0.5, 1, 1.5, 2, 4× | Bar | App.simulationSpeed | Yes | Read | I→C | I→C | Persistent | Candidate selector disabled; restore speed with clock anchor |
| Elapsed time | Bar / App | App.elapsed, local RAF | Read | Read | I→C reference, local ticks | I→C | Runtime | Revisioned instructor time; hold on disconnect and reconcile without rewinding. Linked Freeze does not stop the clock. |
| Hold pause 800 ms, reset / cancel | Bar / simulationReset | Local handlers; Teaching.resetRevision | Yes | No | I→C generation boundary | I→C | Lifecycle command | Step 3 action generation fence; Step 8 restore baseline, clear histories and timers once, preserve room. Cancel local |
| Transition time: immediate, 5, 10, 30, 60 s | SimulationTransitionTimeControl | App.patientTransitionSeconds | Yes | No | I→C duration + active origin | I→C | Setting + runtime | Restore the original transition at instructor simulation time, not a fresh full-duration ramp |
| Awake, Asleep, Paediatric, saved overrides and custom profiles | Tabs / Panel.applyProfile | Panel.profile, useProductProfiles, App.patientState | Yes | No | I→C values only | I→C | Command + settings | Apply resolved values, not a name lookup; retain gas; supersede HR/MAP effects once. No candidate profile strip |
| Rhythm: sinus, sinus brady/tachy, flutter, AF, SVT, VT, VF, asystole | Panel.updateRhythm | patient.rhythm and heartRate | Yes | No | I→C | I→C | Persistent + override | Publish resulting HR with rhythm; supersede HR effects once |
| ECG morphology: nil, ischaemia, infarction, hyperkalaemia | Panel.updatePatient | patient.ecgMorphology | Yes | No | I→C | I→C | Persistent | Restore selection, keep waveform generation local |
| Morphology severity 0–100% | Panel.updatePatient | patient.morphologySeverity | Cond | No | I→C | I→C | Persistent | Restore with morphology, display only for non-nil selection |
| Heart rate 30–220 | Panel.updateHeartRate | patient.heartRate / Runtime | Yes | No | I→C target only | I→C | Persistent + override | Order supersedeActionTarget(haemodynamics.heartRate) with edit; do not send measured HR |
| Couple pressures | Panel | Panel.pressuresCoupled | Yes | No | Local | Local | Edit preference | Only final paired pressures travel, not the checkbox |
| Systolic 40–220 | Panel.updateSystolicPressure | patient.systolicPressure / diastolicPressure | Yes | No | I→C | I→C | Persistent + override | Transmit coherent pair; supersede MAP effects once |
| Diastolic 20–140 | Panel.updateDiastolicPressure | patient.diastolicPressure / systolicPressure | Yes | No | I→C | I→C | Persistent + override | Same pair and MAP ordering; never reapply coupling on replica |
| SpO₂ ceiling 50–100% | Panel.updatePatient | patient.spo2 | Yes | No | I→C | I→C | Persistent | Not a measured saturation; preserve local oxygenation |
| Peripheral perfusion 0–1 | Panel.updatePatient | patient.peripheralPerfusion | Yes | No | I→C | I→C | Persistent | Restore input, not pleth samples |
| Temperature 30–42 °C | Panel.updatePatient | patient.temperatureC | Yes | No | I→C | I→C | Persistent | Restore separately from visibility |
| Patient respiratory rate 0–40 | Panel.updateModelledRespiratoryRate | respiratory.spontaneousRespiratoryRate | Yes | No | I→C target only | I→C | Persistent + override | Supersede respiration.drive once; preserve set RR in controlled modes |
| Vd/Vt 0.1–0.9 | Panel.updateRespiratory | respiratory.vdVt | Yes | No | I→C | I→C | Persistent | Restore as input, not capnogram |
| VCO₂ 50–600 mL/min | Panel.updateRespiratory | respiratory.co2ProductionMlMin | Yes | No | I→C | I→C | Persistent | Keep CO₂ kinetics local |
| VO₂ 50–600 mL/min | Panel.updateRespiratory | respiratory.oxygenConsumptionMlMin | Yes | No | I→C | I→C | Persistent | Keep O₂ kinetics local |
| Spontaneous VT, dead space, compliance, resistance, FRC, shunt, max SpO₂, sex, height | Profiles / scenario adapter | patient.respiratory | Indirect | No | I→C when present | I→C | Persistent | No independent V3 sliders. Restore resolved fields from profile/stage; optional keys need consistent defaults |
| Anaesthetic sensitivity −1 to +1 | Panel.updateAnaestheticSensitivity | anaestheticPhysiology.anaestheticSensitivity | Yes | No | I→C | I→C | Persistent | Restore with gas and depth context |
| Depth of anaesthesia 1–5 | Panel / simulationInteractionRuntime | anaestheticPhysiology.depthOfAnaesthesia, responseBaseline | Yes | No | I→C target only | I→C | Persistent + override | Manual input supersedes hypnotic effect; distinguish automatic depth and effective display. Preserve baseline |
| Anaesthesia response −1 to +1 | Gas Physio portal | anaestheticPhysiology.anaestheticResponse | Yes | No | I→C | I→C | Persistent | Use resulting baseline and patient fields; do not run depth effects twice |
| FiSevo 0–8% in Physio | Gas Physio portal | anaestheticGases.fiSevoPercent | Yes | No | I→C | I→C | Persistent | Same state as footer. Restore setpoint separately from EtSevo |
| FiSevo footer quick adjustment | Gas footer / overlay | anaestheticGases.fiSevoPercent | Yes | Yes | Both | Both | Persistent | Candidate proposes 0.1% increments; instructor wins conflicts. Pending slider value is local only. No automatic depth input |
| Open / settle FiSevo slider | Gas | fiSevoActive and settle timer | Yes | Yes | Local | Local | Preference | No remote overlay or duplicate log |
| EtSevo, FeO₂, MAC, eyes and effective depth | Gas / Panel | Local gas refs, respiratory output and Runtime | Read | Read | Local | Local derived | Runtime | Checkpoint needed for running gas state; do not stream display values or alter kinetics |

**Interaction to test before Drugs/Events:** the UI passes the effective patient to controls, but the Link publishes the target patient. A whole-object edit during a ramp can carry interpolated values. The ordinary transition helper interpolates rhythm, HR, systolic/diastolic, SpO₂ and perfusion only; it does not carry the full nested state on intermediate frames. Any changed patient snapshot may start a new ramp. Protect unrelated fields and preserve the existing calculations. Manual overrides can change the runtime even when the numeric target is unchanged, so a settings diff is not enough.

## 3. Ventilator: one strip, two paths

All rows use Vent and its existing conversion helpers. C changes are optimistic local edits followed by a mode- and revision-checked proposal; I applies the proposal and publishes the resulting patient settings. The worker stores one pending change, and the client coalesces rapid edits by setting. A newer instructor edit wins. Never use this replaceable slot for repeat interventions. **M** = VC-AC, PC-AC, SIMV-VC, SIMV-PC, VG-PC; **V** = VC-AC, SIMV-VC; **S** = PSV, SIMV-VC, SIMV-PC.

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Mode: MANUAL, VC-AC, PC-AC, PSV, SIMV-VC, SIMV-PC, VG-PC | Vent.selectMode | respiratory.ventilatorMode | all | all | Both | Both | Persistent | Commit first; revalidate queued keys against the new mode |
| FiO₂ 21–100% (1) | Vent / Slider | respiratory.fio2 | all | all | Both | Both | Persistent | Convert percent to fraction once |
| PEEP 0–20 (1) | Vent / Slider | respiratory.peepCmH2O | all | all | Both | Both | Persistent | Preserve units and mode |
| RR / SIMV RR 5–40 (1) | Vent / Slider | respiratory.ventilatorSetRate | M | M | Both | Both | Persistent | Preserve I:E with derived inspiratory time |
| VT / VT target 250–800 mL (10) | Vent / Slider | respiratory.ventilatorSetTidalVolumeMl | V + VG-PC | V + VG-PC | Both | Both | Persistent | Restore target, not delivered VT |
| I:E 1:0.5–1:8 (0.1) | Vent / Slider | respiratory.ventilatorInspiratoryTimeSeconds | M | M | Both | Both | Persistent | Use existing rate/time conversion and rounding |
| Flow 10–140 L/min (1) | Vent / Slider | respiratory.ventilatorInspiratoryFlowLMin | V | V | Both | Both | Persistent | Keep with volume settings |
| Plateau 0–20% Ti (1) | Vent / Slider | respiratory.ventilatorPlateauPercent | V | V | Both | Both | Persistent | Preserve percent units |
| Pinsp 5–30 (1) | Vent / Slider | respiratory.ventilatorPressureControlCmH2O | PC-AC + SIMV-PC | PC-AC + SIMV-PC | Both | Both | Persistent | Validate pressure mode |
| Pmax 20–60 (1) | Vent / Slider | respiratory.ventilatorVolumeGuaranteePressureLimitCmH2O | VG-PC | VG-PC | Both | Both | Persistent | Do not conflate with Pinsp |
| PS 0–25 (1) | Vent / Slider | respiratory.ventilatorPressureSupportCmH2O | S | S | Both | Both | Persistent | Preserve latest settled value |
| ETS 5–80% (5) | Vent / Slider | respiratory.ventilatorTerminationSensitivityPercent | S | S | Both | Both | Persistent | Reject inactive-mode edits |
| Sync 5–75% (5) | Vent / Slider | respiratory.ventilatorSimvSyncWindowPercent | SIMV-VC + SIMV-PC | SIMV-VC + SIMV-PC | Both | Both | Persistent | Reject outside SIMV |
| Select setting, slider preview, dismiss / settle | Slider | activeKey and overlay | Yes | Yes | Local | Local | Preference | Never mirror focus or slider visibility |
| Delivered RR, VT, minute ventilation, peak pressure | Vent | Local effective ventilation / respiratory state | Read | Read | Local readout; RR/VT also in patient | Local derived | Runtime | Keep measured values separate from setpoints; no waveform traffic |

**Boundary conditions:** validSnapshot checks shape, not the complete numeric ranges of instructor fields. validSetting checks candidate ranges, steps and active modes. A lost publish response can be retried with the identical payload. A stale base or new instructor snapshot can discard a candidate proposal. On disconnect the client clears the proposal and queue. A local edit made while disconnected may still change the local strip, but is not a committed setting. Test a mode change, fast slider drag, simultaneous instructor change and reconnect without adding another strip.

## 4. Drugs and Events

**Step 8C · 30 December 2026 · v1.3.1.41** — Recovery is distinct from permission to administer a drug. Restoring an instance never records a new administration.

| Mode / product | Drug authority | Refresh behaviour |
|---|---|---|
| Anaesth Simulation, both roles | V3 instructor checkpoint and accepted interventions | Existing room recovery only. No local Standalone import. |
| Anaesth Standalone | Local action runtime | Same-tab, single-use checkpoint, under five minutes. Restore effects, history, simulation time, pause and speed. |
| Classroom rehearsal / Remote assignment | Local scenario runtime | Require a recovered matching case and stage, with assignment scope for Remote. Do not replay a drug as a stage trigger. |
| ITU shared monitor | Product-specific action library | Same local recovery for available drug definitions, isolated from Anaesth. |
| MV | No corresponding drug runtime | Not applicable. |

Reset clears local drug recovery. The Session Logger retains its own history policy. Step 8D restores the last BIS numerical sample separately, not historical trend points.

The table enumerates the 32 built-in fallback definitions, not an assertion about the live database. The panel loads Anaesth/all definitions from Supabase; the fallback is used initially and on a failed load. For a live definition use its ID, short-press mode, long-press mode, effect list, priority and access policy. A custom action is not a special network opcode.

**V3 access:** The existing visual role continues to determine layout, not authority. The linked panel submits through the [clinical adapter](src/session-management/anaesthActions.ts). The instructor validates the actual room role and pinned definition at decision time. A visible candidate button may be refused. Explicit room grants for events are separate from Teaching. Both† requires a definition marked allowed or a current grant. The three display-only definitions stay local to each monitor.

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Propofol (propofol) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Fentanyl (fentanyl) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Remifentanil infusion (remifentanil) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes | Both | Both | Start / stop + dose | Restore running state, onset, intensity and release tail; never replay a toggle |
| Relaxant (relaxant) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Neostigmine (neostigmine) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Sugammadex (sugammadex) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| TIVA (Propofol TCI) (tiva) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes | Both | Both | Start / stop + dose | Restore running state, onset, intensity and release tail; never replay a toggle |
| Atropine (atropine) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Ephedrine (ephedrine) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Phenylephrine (phenylephrine) | Actions.trigger | Runtime.activeEffects | Yes | Yes | Both | Both | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Noradrenaline infusion (noradrenaline) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes | Both | Both | Start / stop + dose | Restore running state, onset, intensity and release tail; never replay a toggle |
| Adrenaline infusion (adrenaline) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes | Both | Both | Start / stop + dose | Restore running state, onset, intensity and release tail; never replay a toggle |
| Beta blocker (beta-blocker) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes | Both | Both | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Antibiotics (antibiotics) | Actions.trigger | Runtime.actionLog | Yes | Yes | Both | Both | Momentary | Preserve distinct log/trigger identity even without active effects |
| Induction (induction) | Actions.trigger | Runtime.actionLog | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Momentary | Preserve distinct log/trigger identity even without active effects |
| Maintenance (maintenance) | Actions.trigger | Runtime.actionLog | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Momentary | Preserve distinct log/trigger identity even without active effects |
| Awakening (awakening) | Actions.trigger | Runtime.actionLog | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Momentary | Preserve distinct log/trigger identity even without active effects |
| Laryngoscopy (laryngoscopy) | Actions.trigger | Runtime.activeEffects | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Pain (pain) | Actions.trigger | Runtime.activeEffects | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Surgery (surgery) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Hypertension (hypertension) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Hypotension (hypotension) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Tachycardia (tachycardia) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Bradycardia (bradycardia) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Hypovolaemia (hypovolaemia) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop + severity | Restore running state, onset, intensity and release tail; never replay a toggle |
| Bleeding (bleeding) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop + severity | Restore running state, onset, intensity and release tail; never replay a toggle |
| Apnoea (apnoea) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop | Restore running state, onset, intensity and release tail; never replay a toggle |
| Curare Cleft (diaphragm-return) | Actions.trigger | Runtime.activeEffects | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Momentary | Retain distinct dose/event IDs and live effects; skip expired history |
| Bronchospasm (bronchospasm) | Actions.trigger | Runtime.activeToggleActions | Yes | Yes\* | I→C; Both† if granted | I→C; Both† if granted | Start / stop + severity | Restore running state, onset, intensity and release tail; never replay a toggle |
| Inv BP (monitor-inv-bp) | Actions.trigger | Runtime + Displays | Yes | Yes\* | Local | Local | Display toggle | Both roles restore their own selection on same-tab refresh; see separate Candidate display commands |
| BIS (monitor-bis) | Actions.trigger | Runtime + Displays | Yes | Yes\* | Local | Local | Display toggle | Both roles restore their own selection on same-tab refresh; see separate Candidate display commands |
| Temp (monitor-temp) | Actions.trigger | Runtime + Displays | Yes | Yes\* | Local | Local | Display toggle | Both roles restore their own selection on same-tab refresh; see separate Candidate display commands |

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Custom Anaesth/all drugs and events | Library / Actions | EdusimActionDefinition + Runtime | Cond | Cond\* | Both† | Both† | Definition-specific command | Pin validated catalogue revision and effects. Reject missing, changed or wrong-product IDs; never accept effects from candidate |
| Dose or severity picker: long press, level button, low/medium/high | EdumonActionButton / Actions.selectLevel | V3 selections / local standalone levels | Cond | Cond | Both† | Both† | Command | Preserve 0.65 / 1 / 1.35 scales. Synchronise the selected level without administering a dose |
| Change a running dose or severity | Actions.selectLevel | Runtime.setActionIntensity | Cond | Cond | Both† | Both† | Command | Bind to the running instance, not a later restart. Do not activate again |
| Stop or reverse | Actions.trigger / Runtime | Active toggle and stoppedAtSimulationTime | Cond | Cond | Both† | Both† | Command | Explicit stop, existing recovery/persist rules. Reversal drugs use their own definition; no invented undo |
| Instructor permission grant / revoke by hold | Actions.toggleCandidatePermission | V3 room grants / Teaching RPC | Yes | No | I→C | I→C | Policy | Instructor hold grants or revokes restricted events in the current room; revalidate on approval |
| Expand/collapse Drugs, Events, Monitoring; open menu; flash | EdumonActionSection / EdumonActionButton | Local state and timers | Yes | Yes | Local | Local | Preference | No remote clicks, menu state or flash replay |
| Edit action library | Actions / platform menu | Auth / Library | Auth\* | Auth | Local navigation | Local | Library | Separate editor. A saved change must not mutate a running intervention |

## 5. Monitoring, alarm and display controls

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Candidate display: Inv BP, BIS, EtCO₂, Temp | Actions → Monitoring | V3 room command; candidate visibility | Yes | No | I→C | I→C | Show / Hide | One application per revision. Local overrides survive refresh until a new command. Reset and replacement discard old commands. |
| Show invasive BP checkbox | Panel / patient-control-cleanup.css | showInvasiveBloodPressure and DOM attribute | No | No | Hidden | Local | Legacy preference | Hidden by CSS in main.tsx; keep hidden, preserve its existing alarm gate |
| Inv BP / BIS / Temp instructor-only copies | Actions.renderInstructorOnlyMonitors | Displays.INSTRUCTOR_ONLY_MONITORS | Teaching only | No | Legacy only | Local | Preference | Keep instructor-only overrides independent from shared switches; no new panel |
| EtCO₂ / capnography button | Displays.syncCapnographyButton | Local display set / DOM bridge | Yes | Yes\* | Local | Local control; I→C for scenario | Display toggle | Both roles restore their own local switch on refresh. The separate scenario setting is unchanged. See also Candidate display commands. |
| BIS value / trend | EdumonBisTrend | Single workspace owner | Read | Read | Instructor seed plus local sample | Same | Runtime | Index, displayed sample, time, phase and jitter recover. Latest valid sample wins. Visibility and history remain local; no new publication. |
| Temperature, capnography and ART | EdumonTemperatureSurface / EdumonCapnographySurface | Local measurement and display hooks | Read | Read | Local | Local derived | Runtime | Both roles restore local visibility on refresh. |
| TOF stimulation / measure | Gas.startTofMeasurement | tofMeasuring, tofTimerRef, tofReading | Yes | Yes | C→I only | C→I only | Measurement | Instructor measurements stay local. Candidate press highlights the instructor tile; the result updates it once. Restore completed readings only, scoped to the current simulation and reset |
| NIBP display / start short press, dismiss | Cuff | open and long-press timer | Yes | Yes | Local | Local | Preference | Open menu only; outside dismiss local. Legacy inactive tile removed by Bar |
| NIBP STAT / hold tile | Cuff / Link | Room.nibp | Yes | Yes | Both request; I→C result | Both | Measurement | One extra cuff cycle, preserve auto schedule; defer a due cycle until the cuff is free. No repeat on refresh |
| NIBP 2 / 3 / 5 min, Off | Cuff / Link | Room.nibp | Yes | Yes | Both request; room schedules | Both | Persistent + timer | One simulation-time schedule and countdown, using instructor speed and pause. Restore current cuff, next due time and last value. Off cancels next cycle, not current reading |
| Alarm limits button, dialog, tabs, Done / close | App / Limits / SharedAlarmLimitsControl | alarmLimitsOpen and dialog state | Yes | Yes\* | Local | Local | Preference | Preserve existing launch points. Main, CVS, Resp and Temp are local views of the same limits; hide empty groups. |
| HR low and high 20–250 | Limits / VerticalDualAlarmSlider | App.alarmLimits.heartRateLow / High | Yes | Yes\* | Both | Both | Persistent | Restore current pair, preserve existing slider constraints |
| SYS low and high 40–220 mmHg | Limits / VerticalDualAlarmSlider | App.alarmLimits.systolicLow / High | Yes | Yes\* | Both | Both | Persistent | Default 90 / 180; shared by visible ART and completed NIBP |
| DIA low and high 20–140 mmHg | Limits / VerticalDualAlarmSlider | App.alarmLimits.diastolicLow / High | Yes | Yes\* | Both | Both | Persistent | Default 50 / 100; shared by visible ART and completed NIBP |
| MAP low and high 20–180 | Limits / VerticalDualAlarmSlider | App.alarmLimits.mapLow / High | Yes | Yes\* | Both | Both | Persistent | Restore pair. NIBP evaluates on a completed measurement, not a later limit edit |
| EtCO₂ low and high 0–120 mmHg | Limits / VerticalDualAlarmSlider | App.alarmLimits.etco2Low / High | Yes | Yes\* | Both | Both | Persistent | Default 30 / 50; local capnography and valid ventilation required for evaluation |
| RR low and high 0–40/min | Limits / VerticalDualAlarmSlider | App.alarmLimits.respiratoryRateLow / High | Yes | Yes\* | Both | Both | Persistent | Default 8 / 30; use the local capnography rate, not the ventilator setting |
| Temperature low and high 30–42 °C | Limits / VerticalDualAlarmSlider | App.alarmLimits.temperatureLow / High | Yes | Yes\* | Both | Both | Persistent | Default 35.5 / 38, step 0.1 °C. Only the local displayed model value is eligible |
| SpO₂ low and high 50–100 | Limits / VerticalDualAlarmSlider | App.alarmLimits.spo2Low / High | Yes | Yes\* | Both | Both | Persistent | Restore current pair; do not overwrite measured SpO₂ |
| Silence 2 min / hold 800 ms for 10 min | Hardware / Alarm | localSilenceUntil, alarm lifecycle | Yes | Yes\* | Local | Local | Timed command | Keep silence and expiry local to each monitor |
| Acknowledge / clear silence | Alarm / Hardware | acknowledgeCurrent, silenceFor, reset | Indirect | Indirect | Local | Local | Command | No separate V3 acknowledgement button; do not transmit acknowledgement or silence |
| Alarm eligibility and evaluation | alarmDefinitions / alarmSources | Local effective patient, measured ART SYS/DIA/MAP, respiratory SpO₂, EtCO₂, RR, temperature, completed NIBP and visibility | Read | Read | Local | Local derived | Runtime | No general V3 enable switch. Preserve measured/modelled sources, hidden-parameter rules, VF/asystole and completed-cuff semantics |
| Freeze / unfreeze | Hardware / useSimulationDisplayControls | App.frozen, frozenSamples, LinkedWaveformFreeze | Yes | Yes | Local | Local | Display state | Hold only local traces and scales. The clock, effects, readings and alarms continue unless paused. Unfreeze never resumes the simulation. |
| Laser on / off, pointer move, exit | Hardware / TeachingLaserPointerSurface | laserActive, pointer and Teaching session context | Yes | Yes\* | Local / legacy | I→C; local use preserved | Ephemeral | Use existing coordinates, throttle and expire. No stale point on rejoin. No V3 pointer channel today |

## 6. Teaching, media and scenarios — conditional paths, not a second room

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Teaching tab, collapse, Sessions panel | Panel / SharedTeachingTab | Local tab and sessionPanelOpen | Yes | No | Local | Local | Navigation | Keep current tab rules, show V3 connection not legacy join |
| Question type, tags, environments, title, prompt, options, correct choice, add/remove, compose, save, search, edit/use | TeachingInstructorWorkspace | Teaching library and draft | Auth | No | Library only | Local | Authoring | Do not transport drafts or account records |
| Present prompt / poll / MCQ, release answer, close | TeachingInstructorWorkspace | useTeachingPrompts | Cond | No | Legacy only | I→C | Presentation | Requires actual Teaching instructor today. Step 7: use stable presentation identity and retain current prompt only |
| Choose, submit, hide, reopen, continue, return | TeachingCandidateOverlay | Prompt ID, response and local UI | No | Cond | Legacy only | C→I→C | Response | Submit once per prompt/participant. Hide and choice before submission stay local |
| Media title, environment, file, select, preview, categories, delete, add/remove from scenario | TeachingMediaInstructorPanel | Media library / draft selection | Auth | No | Library only | Local | Authoring | Do not sync file uploads or editor gestures |
| Make available / remove, present / stop, media laser | TeachingMediaInstructorPanel / TeachingMediaLaser | useTeachingMediaPresentation | Cond | No | Legacy only | I→C | Presentation | Restore current presentation by ID, no old pointer. Requires Teaching session today |
| Hide/show, drag, playback | TeachingMediaCandidateOverlay | Local viewer state | No | Cond | Legacy only | Local; response as needed | Preference | Keep layout local; only share required playback or acknowledgement state |
| Session log collapse, open, drag, close, save, clear | TeachingSessionLogPanel | Teaching/local log | Cond | No | Legacy only | Local | Diagnostic | Logs are not receipts; do not use log viewer to drive runtime |
| Scenarios: static/dynamic tabs, refresh, duplicate, delete, open Studio | InstructorScenarioLibraryController | Account scenario library | Auth | Auth\* | Library only | Local | Authoring | Local account actions; no duplicated scenario launch |
| Load / start saved scenario | Bar / InstructorScenarioLibraryController | useTeachingScenarioRuntime | Auth | Auth\* | Local; settings may travel | I→C | Lifecycle | Pin scenario revision, run identity and baseline; only I starts. Linked route excludes extra query parameters |
| Stage indicator, manual advance, branch, trigger hold, trigger pause/continue | Bar / Scenario | Stage and trigger runtime | Cond | Cond\* | Local | I→C | Command | Step 9: restore active stage, branch, elapsed time and trigger state. Only I evaluates and advances |
| Automatic triggers, stage actions and monitor switches | scenarioAdapter / scenarioMonitoring | Scenario runtime / Runtime | Indirect | Indirect | Local | I→C | Command | Use same accepted-command path, including no-effect actions. Deduplicate by run, stage visit and trigger |
| Scenario media, end / acknowledge, answer selection and submit | Scenario | scenarioMediaState and scenarioQuestionState | Cond | Cond\* | Local | I→C; C→I response | Presentation / response | Restore active item and first accepted response; no resubmission or score transfer through patient settings |
| Exit, stop, complete, restart scenario | Scenario / Bar | Scenario runtime and reset handlers | Cond | Cond\* | Local | I→C | Lifecycle | Preserve room, invalidate previous run once. No replay of earlier stage actions |

## 7. Reuse without replacing the engine

| Existing code | Reuse | Do not transplant |
|---|---|---|
| [V1 Teaching](src/teaching/session/useProductTeachingSession.ts) and [simulationActionBridge](src/edumon/simulationActionBridge.ts) | Command IDs, actor identity, suppression of remote echoes, reset boundaries and runtime snapshot shape | Latest-log-entry polling, merged patches or clear-and-reactivate recovery. Grouping by action, mode, start time and intensity can collapse separate same-tick doses. Reactivation can generate new logs, triggers and effect identities. |
| [ActionRuntime](src/edusim/actions/ActionRuntime.ts), [ActionEffect](src/edusim/actions/ActionEffect.ts), [actionPhysiology](src/edumon/actionPhysiology.ts) | Existing activation, deactivation, intensity, supersession, weighting and local physiology | A second evaluator, copying measured values into targets, deduplication by action ID or assuming an empty effect list means no event |
| [V2 engine](src/session-v2/engine.mjs), [authority host](src/session-v2/authorityHost.mjs), [checkpoint tests](scripts/session-v2-checkpoint-regression.mjs) | Epoch fencing, participant-scoped receipts, durable commit before acknowledgement, ordered recovery, failure fixtures | V2 authority engine, its simulation clock, preview route or WebSocket transport |
| [V2 catalogue](src/session-v2/adapters/anaesthLibrary.mjs) and [V2 adapter](src/session-v2/adapters/anaesth.mjs) | Validate a pinned, versioned catalogue and typed commands; use existing measurement, alarm and bronchospasm test cases | V2's narrower definition projection, pilot effects and limits. It omits long-press mode; its alarm silence clock and cap differ. Validate the complete current Anaesth definition instead. |
| [V3 regression](scripts/session-v3-join-regression.mjs) | Real Worker/room requests, mocked transport, static route rendering and ventilator assertions | Do not interpret static markup, the settings test harness or a passing build as evidence of live drug synchronisation. |

## 8. Implementation sequence

### Step 2 · v1.3.1.13 — transport only

| Control | Component | State owner | I | C | Current | Target | Class | Recovery / dependency |
|---|---|---|---|---|---|---|---|---|
| Inert probe (no GUI) | [Channel](src/session-management/interventionChannel.ts) / [exchange](worker/sessionV3Interventions.mjs) | V3 room journal, per-device applied cursor | Propose, decide | Propose | Opt-in test adapter only | Both via instructor | Ordered command | Deduplicate by ID, replay current generation, fence unapproved work on replacement |
| Probe reset (no GUI) | Channel / room | Room generation | Yes | Receive | Test barrier only | I→C | Lifecycle | Old generation cannot replay; no clinical reset wired |

**Evidence:** [Worker and two-client fixtures](scripts/session-v3-intervention-regression.mjs) cover acceptance, rejection, same-time presses, lost replies, storage failure, restart, replacement, expiry, reset, bounded delivery and gap recovery. [V3 regression](scripts/session-v3-join-regression.mjs) also checks mode/setting boundaries and existing role layouts. These are automated tests, not live clinical validation. The original implementation plan follows.

1. **Freeze the baseline.** Keep current settings traffic and add tests first for two links, lost responses, simultaneous edits, old claims, reattachment and expiry. Capture standalone and both linked routes with the same GUI assertions. No changes to the clinical component tree.
2. **Define a small transport contract.** Keep the existing Cloudflare gateway and room. Use an additive, versioned intervention exchange behind a V3 Anaesth capability check, not a second connection or a change to the setting mailbox. Carry a unique ID per gesture, device identity bound to verified writer/claim, role derived by the room, session, writer generation, reset generation, action kind, validated payload, relevant base revision and instructor simulation timestamp. Keep secrets out of the accepted event and the logs. Reject wrong versions and unknown fields. Bound payload size and queue depth; Step 2 gateway limits were 2 KiB for non-publish and 4 KiB for publish. Step 3 allows up to 54,000 bytes for a v2 instructor publish, including a 48,000-byte checkpoint.
3. **Separate proposal from commitment.** The active candidate submits an intent, never a patient or effect payload. The room holds an ordered queue for the instructor. Instructor-originated intent uses the same approval path. The instructor validates current settings, role, access and preconditions, then accepts or rejects. Use room serialisation to allocate one accepted sequence and persist its result and receipt before returning success. An uncommitted proposal is not an administration. A conflicting instructor edit wins; an older proposal cannot undo it. A new claim or writer invalidates unapproved work, not committed effects.
4. **Distinguish acceptance from application.** Return the same receipt for an identical retry; reject an ID reused for different content. Track each consumer's last applied sequence, suppress echo, buffer gaps and request missing entries. Use a separate typed adapter for later clinical application. Never coalesce interventions, even in the same simulated second. Keep settings responsive and do not let an intervention retry starve the existing loop.
5. **Fence resets and recovery.** An instructor reset advances a separate generation, invalidates the former queue and establishes a clean boundary even if settings are identical. Treat reset as an ordered barrier, not a visual button press or a revision inferred from the snapshot. Test this with fixtures in Step 2; connect real reset and recovery before enabling live actions in Step 3. Bound retention to the room lifetime; do not prune a receipt while its request could still be retried. Missing history requires a verified checkpoint, never a best guess.
6. **Release the transport with inert test commands only.** Test both roles, rejection, duplicate submission, dropped replies, out-of-order delivery, old writers, replacement, reset and restart. No live clinical action is wired in this release. Confirm existing controls on physical devices before Step 3.

### Step 3 · Drugs and Events — implementation notes and outstanding verification

1. **Establish compatibility and access.** Pin the instructor's complete normalised Anaesth/all catalogue and a deterministic revision, including effects, priorities, modes, level support and permission metadata. Verify the same definition on both clients; treat fallback versus library mismatch as a failed precondition, not permission to improvise. Resolve current candidate access at approval, including supported grants, and keep the V3 role separate from Teaching. No new UI locks. A rejected request must not execute locally.
2. **Build recovery before enabling any clinical command.** The new import/export boundary extends the existing read path with the effect serial counter. Provide a narrow, non-emitting state import at the runtime boundary if needed, without changing effect evaluation. Retain active instances, start/stop times, intensity, recovery/persist behaviour, zero-effect toggles, generation, simulation-time anchor and applied sequence. Use an authoritative checkpoint plus only the accepted suffix. Do not replay historical activations or reconstruct doses from the session log. If a safe restore requires a change outside the approved integration boundary, stop for approval. This is intervention recovery, not the full Step 8 clock/physiology project.
3. **Connect the original buttons.** In linked Anaesth only, route Actions.trigger and running selectLevel into the coordinator instead of first calling activateAction locally. Commit once, then apply on both devices, including the origin, through the existing Runtime. Use existing local paths unchanged when there is no linked V3 room. Preserve long-press suppression, flash and level indicators. An idle level choice is local; send its selected scale with the next activation.
4. **Add momentary commands first.** Distinguish two real same-tick presses from a retry, including empty-effect events and reversal definitions. Use instructor simulation time, not each browser's wall clock. Preserve the single accepted event identity for logging and future scenario triggers.
5. **Add explicit start, stop and intensity operations.** Never send a blind toggle. Use the expected running instance and version so a delayed stop or dose change cannot affect a new infusion. Keep release tails, overlapping effects and custom constraints. Apply the same mechanism to clinical events and bronchospasm severity. Leave monitor switches for Step 5, not the clinical queue.
6. **Order overrides with actions.** Capture profile, rhythm, HR, pressure, respiratory drive and manual depth supersession at the existing input boundary. Preserve the effect of a deliberate override even when the value is unchanged. Do not send auto-depth updates as operator commands. Fence real resets before actions resume and never let a late checkpoint revert a newer change.
7. **Validate as one coherent clinical path.** Exercise both roles and mixed versions, including running infusion refresh, same-tick doses, replacement, expiry, reset, interrupted connection and pending events. Do not enable a partial clinical path that can duplicate an administration or lose an active effect. Stop for physical confirmation before Step 4.

**Guarantee boundary:** a receipt alone cannot guarantee exactly-once execution across a browser crash. A crash can occur after local application but before the acknowledgement. Reconstruct the verified state and applied position together on a fresh page; never issue a second administration to determine what happened. If the checkpoint or definition is missing, fail closed for that operation and report the gap. Do not claim full physiological convergence until Step 8 verifies clock, gas, transition and respiratory recovery.

## 9. Regression gates and physical checks

| Risk | Automated release gate | Physical check after the relevant merge |
|---|---|---|
| Connection or layout regression | Preserve session-v3-join-regression, session-management-regression and teaching-join-regression. Compare real role markup and single strip, including narrow workspace. | Open the link twice, then refresh. No name; only newest candidate follows. Candidate Controls shows Actions only. Instructor retains four tabs. |
| Lost or stale settings | Test every valid mode/key pair and invalid ranges, steps, stale bases and reattach. Exercise concurrent command and slider input separately. | Change HR, pause, speed, VC-AC VT/RR and PSV PS from the applicable controls. Expected: instructor settings win conflicts, rapid edits settle, unrelated state survives. |
| Double or missed administration | Test same-ID retry, two IDs at one time, duplicate response, both writers, reordered delivery, pre-commit loss and crash after commit. Count runtime calls and effect instances, not just button colours. | Step 3 only: one press on either side gives one accepted intervention on each; two deliberate presses give two. A refresh must not add another. |
| Wrong toggle or intensity | Test start, repeated start, level change, stop, restart, delayed old stop, recovery tails and log-only actions. | Step 3 only: start an infusion, change level, refresh a device, then stop from the other. The same infusion remains active until stopped, with no second start. |
| Old state overrides new | Test reset during a pending request, replacement, stale writer, missing checkpoint, different catalogue versions, paused time and reconnect. Verify no remote echo or repeated trigger. | Step 3 only: reset with an active event, then reconnect. The old event must not return. Check an existing manual HR override on both devices. |
| Changes outside Simulation | Run npm run build (test:core, V2, type checks, production bundle, offline manifest); keep Standalone, Teaching, Classroom, Remote, MV, ICU and offline routes independent. | Open Standalone Anaesth, use the same local controls without a room. No new locks or duplicated controls. |

For every **functional** release update applicable versions, LOPPJUSIM_CHANGELOG.md, SESSION_ARCHITECTURE_V3.md as relevant, and this matrix. Use a focused PR and merge only after passing checks. Keep Cloudflare branch previews off. The user performs live browser and physical tests. Do not combine major steps. After Step 3, follow the approved order: 4 gas/respiratory, 5 measurements and shared visibility, 6 alarms, 7 display/presentation, 8 full clock and recovery, 9 scenarios, 10 read-only displays, 11 MV/ITU. LAN, WebRTC migration, offline hosting and native apps remain deferred.

**Maintenance:** update the affected rows in the same PR as each integration. Record the audited commit, actual direction, authority, recovery boundary and regression evidence. Distinguish planned behaviour from verified behaviour. The audit itself is documentation only; it does not change the running version.
