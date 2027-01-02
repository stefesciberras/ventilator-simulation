# loppjuSIM development change log

## Unreleased — build pipeline

- Time the core, Session V2 and monitor geometry regression scripts individually. Preserve their order and stop on the first failure.
- Separate production bundling from verification. Keep the existing Cloudflare build gated by the full suite until [required GitHub checks](docs/BUILD_PIPELINE.md#before-changing-cloudflare) are enforced. No simulator version change.

## 1.3.1.63 — Settings v0.5.0.3: Display (2 January 2027)

- Configure independent instructor and candidate startup monitors for Anaesth and ICU, and optional waveform slots for MV. Display uses the existing scope, permissions, drafts, publishing, history, rollback and factory reset workflow.
- Pin a published revision for each session or assignment. Preserve role-local changes on refresh and restore the pinned defaults on reset. Existing scenario restrictions and instructor display commands take precedence. No new slave connection mode is introduced.
- Prepared the [Display migration](supabase/migrations/20270102120000_display_configuration.sql) for separate approval. See [Configuration](docs/CONFIGURATION.md#display-startup-profiles) for setup, factory choices and fallbacks.

## 1.3.1.62 — Step 4E.2C: Anaesth V3 Simulation media (2 January 2027)

- [Present active library media to the joined candidate](src/teaching/scenario/README.md#step-4e2c--anaesth-v3-simulation-media) without exposing the instructor's library, signed link or stage controls. Restrict retrieval to the active room and visit.
- Use the existing instructor-authoritative sequence for acknowledgements and playback completion. Recover local video position without autoplay, duplicate stage entry or clinical replay.
- Add paired browser, Worker and gateway regression coverage. Studio remains at 0.13.3. No new modes, database migration or production configuration changes.
## 1.3.1.61 — Anaesth Simulation: join by code (2 January 2027)

- [Join from a fixed tablet](SESSION_ARCHITECTURE_V3.md#13161--join-anaesth-simulation-by-code) via Simulation → Join with code. The instructor checks the tablet reference and approves the request. QR and link joins remain available.
- A six-character code expires after five minutes or on admission, replacement or session end. A code request never displaces a connected or suspended candidate. Refresh and wake use the same tab claim as a link join.
- Cover signed approval, attempt limits, expiry, cancellation, competing QR joins and tab recovery. No new hosting bindings, clinical changes or offline pairing.

## 1.3.1.59 — Step 4E.2B: Standalone scenario media (2 January 2027)

- [Open stage media in a separate viewer](src/teaching/scenario/README.md#step-4e2b--standalone-scenario-media) across MV, Anaesth and ITU. Hide, reopen and retry without advancing the case.
- Require loaded media for acknowledgement and real playback for video completion. Stop playback on pause and recover the playhead per visit without autoplay or duplicate actions.
- Add viewer and product regression coverage. Studio remains at 0.13.3. V3 candidate media delivery is deferred to 4E.2C.

## 1.3.1.58 — Step 4E.2A: Scenario Studio 0.13.3 (1 January 2027)

- [Select, upload and preview stage media](src/teaching/scenario/README.md#step-4e2a--studio-0133-media-stages) in MV, Anaesth and ITU using the instructor's existing product-filtered library. Replace or detach an item without deleting it.
- Keep stable references in saved scenarios and schema v1 JSON, not signed preview URLs. Flag incompatible media paths and avoid introducing a second manual path when reopening an authored Anaesth or ITU media stage.
- Add automated editor and adapter coverage. No changes to playback, candidate delivery, simulator engines, permissions or deployment configuration.

## 1.3.1.57 — V3 scenario regression timing (1 January 2027)

- Drive the V3 test room clock with the paired Anaesth monitor frames. Browser setup, polling and refresh no longer add wall time to a scripted transition.
- Drive the candidate's answer poll before checking the first receipt. Retain the original 0.001 tolerances and report the role, time and values on a mismatch. No simulator or deployment changes.

## 1.3.1.56 — Paused controls (1 January 2027)

- Block learner input and control navigation during a simulation pause. Keep the monitor visible and show a paused notice. A self-directed learner can still resume their own clock.
- Queue new instructor and Standalone actions in the open monitor until Resume. Explain pending actions in a status notification. Reset, session end and full reload cancel unsubmitted actions rather than replaying them.
- Reject new paused V3 candidate requests at the room boundary. Do not replay an unaccepted action, setting or answer on resume. Existing accepted effects and recovery remain unchanged.

## 1.3.1.55 — Scenario Studio 0.13.2 (1 January 2027)

- Default action paths to Either, including missing actor values on Anaesth and ITU conversion. Keep explicit actor restrictions. Verify one Propofol menu activation advances Standalone without a second dose.
- Keep the stage controls and Show scenario action instructor-only in V3 Simulation. Candidates can reopen an unanswered MCQ from Session without opening the controls.
- Open unanswered questions in a separate dialog on stage entry. Preserve learner-only answering in Simulation, first-answer scoring and recovery. No change to the clock or clinical engines.
- Switch Studio to `loppjusim-scenario` exports and `clinical-action` triggers. Older exports are incompatible. See [scenario format and behaviour](src/teaching/scenario/README.md#scenario-studio-0132--action-paths-and-questions).

## 1.3.1.54 — Step 4D: Anaesth V3 Simulation scenarios (31 December 2026)

- Integrate the [shared scenario runner](src/teaching/scenario/README.md#step-4d--anaesth-v3-simulation) with the instructor's V3 room. Support accepted action and setting triggers, branching, instructor overrides, first-answer MCQs and scoped stage logging.
- Restore independent authored transition durations and immediate changes in Anaesth Simulation using the Standalone registry. Recover per-parameter origins and derived effects on both monitors through the existing V3 clock; keep manual transition presets separate.
- Route authored candidate monitoring through existing one-way display commands. Recover the scenario separately from clinical state and do not replay stage actions on refresh.
- Add a paired automated room/monitor regression for role boundaries, lost acknowledgements, refresh, forced actions, reset and replacement. No engine, alarm, layout or database changes. Classroom and Remote remain future work.

## 1.3.1.53 — Step 4C: supervised Standalone scenarios (31 December 2026)

- Connect [the shared scenario runner](src/teaching/scenario/README.md#step-4c--supervised-standalone) to signed-in local cases in MV, Anaesth and ITU. Preserve the existing product adapters, engines, layouts, alarms and linked teaching paths.
- Resolve automatic progression, instructor choices, explicit actions and overrides separately. Recover visits, media, first MCQ answers, score, clock, transitions and display choices. Restore active drug and event instances without reactivation.
- Journal committed stages once and stop an uncertain transition rather than replaying it. Add mounted regression cases for refresh, pause, ownership, interruption, action history, branching and scoring.

## 1.3.1.52 — Step 4B: common scenario execution contract (31 December 2026)

- Add a [shared scenario contract](src/teaching/scenario/README.md#step-4b--execution-contract-not-yet-connected-to-the-apps) for run identity, authority, ordered commands, stage visits and recovery. Separate observed actions, instructor overrides and explicit execution requests. Keep the existing branch resolver and first-answer scoring.
- Validate MV, Anaesth and ITU documents without adding editor-only continuation paths. Test current and legacy formats, actor filters, priority, ANY/ALL, loops, terminal questions, duplicate commands and per-learner isolation.
- Contract and fixtures only. No live scenario wiring, changes to existing permissions, clinical engines, alarms, layout, transport or deployed services.

## 1.3.1.51 — Step 3E: Simulation regression verification (31 December 2026)

- Fix the mobile suspension regression from [Build #1269](https://github.com/stefesciberras/ventilator-simulation/actions/runs/52931564041). The test now waits for the held follow response rather than counting event-loop turns. It drains the pending request before checking timer cleanup and preserves the original failure.
- Exercise the real Anaesth restricted-event permission path across separate instructor and candidate runtimes. Verify denied access, forgery rejection, grant, lost reply, same-claim reconnect, start/stop, instructor reattachment, revocation and denial after reconnect.
- Test and documentation changes only, apart from the version labels. No changes to session behaviour, engines, layout, alarms, permissions or scenario execution.

## 1.3.1.50 — Simulation candidate display commands (31 December 2026)

- In linked Anaesth Simulation, instructors can show or hide Inv BP, BIS, EtCO₂ and Temp on the candidate monitor from Actions → Monitoring → Candidate display. These are live commands, separate from the instructor's own display and from scripted scenarios.
- Candidates can still change their own displays. A new instructor command overrides that choice for the selected monitor only. The instructor sees the last accepted command, not the candidate's current visibility.
- Added role, retry, refresh, reset and replacement checks. No change to engines, clinical actions, alarm rules, other teaching modes or MV.

## 1.3.1.49 — Step 3A: Simulation candidate lifecycle (31 December 2026)

- Prevent a displaced claim from reclaiming a single-candidate room via a delayed invitation retry. Allow the last candidate to resume from the lobby or leave after the presence lease expires. Keep the original room deadline.
- Recheck the instructor snapshot after suspension, reject stale replies and coalesce wake events without registering again. Share browser lifecycle and presence handling with the existing teaching hook.
- Cover duplicate registration, replay, refresh, mobile suspension, reconnect, leave, replacement and room end. See [the lifecycle contract](SESSION_ARCHITECTURE_V3.md#13149--step-3a-simulation-candidate-lifecycle) for the bounded replay history and product boundaries. Settings remains v0.5.0.2.

## 1.3.1.48 — Step 2: shared run and assignment logic (31 December 2026)

- Use the same live mode reader and local checkpoint ownership rules across MV, Anaesth and ITU. Preserve the existing storage keys and distinguish a launch preference from a connected session.
- Use the shared self-directed assignment hook in MV. Keep the existing MV stage conversion and endpoint rule, monitor routing, and the current reporting run per load.
- Cover mode and role boundaries, assignment refresh with distinct run IDs, stage reporting and explicit exit. See [the consolidation boundaries](SESSION_ARCHITECTURE_V3.md#13148--step-2-shared-run-and-assignment-logic). No new teaching routes, schema or Settings release.

## 1.3.1.47 — Settings v0.5.0.2 (31 December 2026)

- Give Configuration a persistent desktop sidebar and a collapsible mobile section list. Alarms opens first. General, Display, Network, Teaching and Simulation are placeholders only.
- Move alarm revisions to History. Keep the same scope, permissions, simulator selection and unsaved edits while navigating. Viewing a revision is read-only; rollback still requires a clean editor and no saved draft.
- Cover navigation, draft preservation, read-only access and rollback in the Settings regression. No new schema, migration or simulator changes. See [Configuration](docs/CONFIGURATION.md).

## 1.3.1.46 — Step 8G: active transition recovery (30 December 2026)

- Seed the first monitor or integrator window from the saved point in a running transition, not the startup default or selected endpoint. Use the same preparation for local and accepted room state.
- Preserve the remaining duration on repeated MV refreshes, including a paused long ramp at 4×. Leave normal interpolation, smoothing and session ownership unchanged.
- Verify first model input, measured HR and subsequent progression, not just the presence of a saved ramp. See [recovery details and separate transition-start finding](SESSION_ARCHITECTURE_V3.md#13146--step-8g-recover-a-transition-before-the-first-samples).

## 1.3.1.45 — Step 8F: patient depth recovery (30 December 2026)

- Restore base depth and the original response baseline before local measurements in Anaesth and ITU. Preserve the previous automatic depth reference, including a selection made while paused before the first gas frame.
- Keep the instructor snapshot authoritative in Simulation. Use the existing accepted learner, case and assignment identity for local runs. Do not reapply drug effects or replace a running vital-sign transition.
- Add first-frame, repeated refresh, pause/resume, 4×, drug, awakening, reset, isolation and linked role tests. See [the reproduction and recovery rules](SESSION_ARCHITECTURE_V3.md#13145--step-8f-patient-depth-recovery). No new controls or changes to MV.

## 1.3.1.44 — Step 8E: local monitor visibility (30 December 2026)

- Restore BIS, invasive BP, temperature and EtCO₂ selections after a same-tab refresh in Anaesth and ITU. Reuse the V3 display reader and restore logic; keep visibility separate from measurements, active drugs and alarms.
- Keep role, product and run boundaries. Respect explicit scenario exclusions and the existing reset rules. No added room traffic, monitor controls, MV changes or Settings version change.
- Add mounted visibility, first BIS reading and reload geometry checks. See [the recovery rules](SESSION_ARCHITECTURE_V3.md#13144--step-8e-local-monitor-visibility).

## 1.3.1.43 — Settings v0.5.0.1 (30 December 2026)

- Add Dashboard → Configuration → Alarms for Anaesth, MV and ICU. Settings has its own version. Keep organisation permissions, private drafts, publication history and rollback. The included Supabase migration is prepared only.
- Restore factory defaults across all three products in the editor, with explicit save and publish. In a session, reset only the current panel to the pinned organisation defaults.
- Pin limits and priorities for Standalone, Simulation and Classroom at the session boundary and for Remote at assignment issue. Recover temporary edits on same-session refresh without reusing them in new sessions. Keep existing sharing, local silencing, alarm evaluation and physiology.
- Add isolated database, editor, recovery, panel and room lifecycle tests. See [Configuration](docs/CONFIGURATION.md) for fallback and recovery rules.
- Preserve the original monitor row stylesheet and include the Step 8D BIS regressions in the build.

## 1.3.1.42 — Step 8D: BIS numerical recovery (30 December 2026)

- Replace the competing temperature and gas BIS mounts with one shared Anaesth/ITU workspace owner. Restore the unrounded index, displayed sample, phase and jitter against simulated time. Keep presentation and trend history local.
- Use the existing tab and instructor clinical checkpoints, with validated sample ordering and reset isolation. No extra room traffic or changes to calculation, drug recovery, clock authority or layout.
- Add mounted numerical regressions for local, scenario and linked recovery. See [the reproduction, coverage and manual checks](BIS_RECOVERY.md), including the separate manual-depth limitation and the current Anaesth-only V3 launcher.

## 1.3.1.41 — Step 8C: local drug recovery (30 December 2026)

- Restore Anaesth Standalone boluses, infusion levels and stop times, blockade, reversal and drug history after a same-tab refresh. Continue from the saved simulation time, speed and pause state. Reset removes the previous drug state.
- Share the local checkpoint lifecycle with manual transitions. Require an accepted matching stage for local Classroom rehearsals and Remote assignments. Apply the same recovery to the shared ITU monitor when its library supplies a drug.
- Initialise capnography at the recovered time instead of letting the first respiratory frame rewind drug progression. No changes to kinetic formulas, waveform generation, V3 authority, Session Logger writes or BIS numerical recovery.
- Add automated refresh, repeated dose, pause, recovery, infusion, reset, transition, product and role isolation tests to the production build.

## 1.3.1.40 — Restore the original MV display (29 December 2026)

- Restore the v1.3.1.38 MV waveform layout and independent measurements column in all modes and roles, including the original reading order, gas tile, spacer and mobile sizing. Revert only the MV presentation changes from #537.
- Keep the shared Anaesth/ITU row alignment and its exact boundary checks. Verify the original MV layout independently of trace selection. No changes to clinical engines, alarms, clock, synchronisation or recovery.

## 1.3.1.39 — Monitor row alignment across products (29 December 2026)

- Replace the Anaesth/ITU height-copying observer and competing fixed grids with shared waveform and reading tracks. Preserve the three-slot minimum, optional ART, capnography and BIS rows, and the separate temperature and NIBP displays.
- Use the same layout in MV, retaining existing three- and four-trace heights. Group related measurements by trace and reserve the wrapping waveform selector's space on both sides. The instructor's readings-only view remains independent.
- Add a Chromium regression check for actual row boundaries, optional displays, alarm styling, numeric updates, viewport changes, pause, freeze and reload. No changes to patient state, waveform generation, session controls or recovery.

## 1.3.1.38 — Step 8B: recover active physiological transitions (29 December 2026)

- Fix the Anaesth Simulation refresh jump. The instructor's authenticated patient snapshot now includes the original inputs, simulation start and duration of an active transition. A refreshed or late monitor evaluates it at the recovered clock time, not at the target or at the start of a new ramp.
- Keep manual recovery local outside shared Simulation. Resume authored stages and intervening manual edits using their existing variable policies. Keep assignment checkpoints separate by tab and assignment, and allow subsequent refreshes to save new progress.
- Adapt MV patient settings and scenario checkpoints to the same recovery contract, accounting for the model's sample window. No database migration or additional clock polling is introduced.
- Cover candidate and instructor refresh, pause, target changes, reset, invalid data, independent durations and repeated recovery. No changes to physiology, alarm algorithms, drug effects, waveform generation or the BIS recovery path.

## 1.3.1.37 — Anaesth V3 Simulation connection fix (29 December 2026)

- Accept and forward the instructor clock on publish and the candidate clock revision on follow. The V3 gateway previously rejected these fields alongside normal monitor exchanges, leaving the candidate paused at the initial 8-second display.
- Exercise the Worker gateway and room together with a running instructor, candidate join, pause and recovery, including interventions, NIBP, TOF and alarm limits. Preserve writer checks, local timing and existing polling.

## 1.3.1.36 — General configuration foundation (29 December 2026)

- Add the [configuration contracts and registry](docs/CONFIGURATION.md) with Alarms as the first module. Derive defaults from the existing catalogue and validate MV, Anaesth and ICU values without changing the running simulator.
- Define factory, organisation, instructor and temporary session precedence. Reuse organisation owner/admin membership for centre administration and keep personal settings private. No platform owner role.
- Define versioned draft, publication, history and rollback interfaces without a persistence adapter or database overrides. Add automated checks for validation, access, scope isolation and revision precedence.

## 1.3.1.35 — Alarm priorities and reset to defaults (29 December 2026)

- Centralise the MV, Anaesth and ICU alarm catalogue and default limits. See [Alarm configuration](ALARM_CONFIGURATION.md) for all proposed rankings and defaults.
- Choose the visible active banner by priority (1–10), then severity, then activation recency. Preserve independent measurement highlights and cleared-message retention.
- Add **Reset to defaults** to each alarm panel. Preserve saved limits, Simulation instructor authority, local Classroom settings and local timed silence. No changes to the simulation engines, physiology or drug kinetics.
- Add automated coverage for ranking, reset scope, settings recovery and role permissions.

## 1.3.1.34 — Shared instructor clock for Anaesth and MV (29 December 2026)

- Run the clock locally between instructor references. In linked Simulation, hold on disconnect and reconcile to instructor time on recovery without rewinding the model. Pause and speed remain instructor decisions. No one-second clock messages.
- Use the same timing rules for existing live Teaching sessions in preparation for Classroom. Keep the lesson clock separate from each learner's scenario progress. Classroom rehearsal, Standalone and Remote remain local.
- Use the existing Anaesth V3 exchanges and MV snapshots. For recovery on the shared Teaching database, apply `supabase/migrations/20261229_session_clock.sql` separately. No production migration is part of this release build.
- Test pause, speed, elapsed time, connection loss, refresh, stale references, instructor replacement, room isolation and independent learner clocks. No changes to the clinical engines, local waveform freeze or alarm rules.

## 1.3.1.33 — Anaesth Patient slider targets across modes (28 December 2026)

- Show the selected HR and temperature in the Patient controls, alongside SYS, DIA, SpO₂ ceiling and peripheral perfusion. Standalone HR no longer follows the measured pulse, and the temperature slider no longer falls back to 37 °C during a manual transition.
- Use the existing target state in Standalone, Simulation, Classroom rehearsal and Remote assignments. Keep existing access restrictions, pressure coupling, temperature timing, monitor readings, alarms, session recovery and logging.
- Exercise all four launch paths in the mounted monitor regression, including drug effects, scenario progression, overlapping edits, instructor recovery and candidate restrictions.

## 1.3.1.32 — Anaesth Patient slider targets (28 December 2026)

- Keep SYS, DIA, SpO₂ ceiling and peripheral perfusion controls at their selected targets during transitions. Preserve the existing linked HR target and standalone HR readout.
- Merge edits into the latest selected patient state. Uncoupled pressure changes retain the other target. Coupled changes use the existing 30% adjustment and pressure ordering.
- Use the existing instructor snapshot and recovery path. Monitor readings and alarms still use the modelled patient. No changes to temperature behaviour, engines, alarm states, session reset or logging rules.
- Add a mounted monitor regression for overlapping adjustments, pressure coupling, measured values, candidate access, recovery and logger attribution.

## 1.3.1.31 — Anaesth V3 instructor Session Log recovery (28 December 2026)

- Rebind the instructor panel to the active room log after the parent configures it. Restore live rows and saved history without mixing standalone and linked sessions.
- Attribute accepted drugs, clinical events and alarm limit adjustments to the originating role and display simulation time. Distinguish separate interventions at the same simulated instant.
- Log linked settings from confirmed instructor publishes, separating candidate requests from concurrent instructor edits. Do not log initial hydration, rejected requests or repeated deliveries.
- Exercise the mounted monitor, replay, refresh, room isolation, candidate restrictions and standalone retention in the regression suite. No change to session reset, sliders, alarm rules or simulation engines.

## 1.3.1.30 — Anaesth alarm limit logging (28 December 2026)

- Record one Session Log event per completed lower or upper limit adjustment across all eight Anaesth parameters. Include the actor, simulation time, old value, new value and catalogue unit in the viewer and CSV.
- Keep standalone entries local. In V3 Simulation, the instructor publish records only accepted edits. Both monitors can read the same accepted history without duplicating entries on retry, refresh or synchronisation.
- Leave live slider behaviour, limit revisions, instructor precedence, alarm evaluation, silencing and simulation engines unchanged.

## 1.3.1.29 — Anaesth temperature alarms (28 December 2026)

- Add low and high temperature warnings at 35.5 and 38 °C. Use the effective model value only, not the display fallback. The Temp tab appears when monitoring is enabled and never selects itself.
- Accept 0.1 °C steps from 30 to 42 °C. Preserve existing integer limits and restore saved preferences with defaults for missing pairs.
- Start a new room with matching clients and worker for the sixteen-field snapshot. Only the limits are shared; visibility, alarm state and silence remain local.

## 1.3.1.28 — Anaesth respiratory alarms (28 December 2026)

- Add EtCO₂ (30–50 mmHg) and RR (8–30/min) to Resp when capnography is enabled. Use the live respiratory output, not the set rate or startup placeholders. A measured zero rate can trigger low RR, but no end-tidal estimate is used without ventilation.
- Use existing critical escalation for low EtCO₂ and warnings for high EtCO₂ and both RR directions. No new delays, separate ventilator alarms or V2 changes.
- Restore saved pairs with defaults for missing limits. Use matching clients and worker in a new room for the fourteen-field schema. Only limits are shared.

## 1.3.1.27 — Compact Anaesth alarm limits (28 December 2026)

- Join the left navigation tabs with square corners and no gaps. Keep the slider cards left-aligned and no wider than 100 px.
- Place units below both limit values. Use 18 px values on desktop, 14 px at widths up to 760 px, and 11 px units. Preserve the existing slider height, touch targets and gesture handling.

## 1.3.1.26 — Anaesth alarm limits layout (28 December 2026)

- Move alarm groups to a narrow left column. Keep upper and lower values above and below each vertical slider in a responsive grid.
- Increase tab and slider touch targets. Keep the handles ordered and allow either to move away from a shared value. Prevent scrolling and workspace swipes during slider drags.
- Leave the catalogue, thresholds, alarm rules, persistence, session synchronisation and simulation engines unchanged.

## 1.3.1.25 — Anaesth pressure alarms and grouped limits (28 December 2026)

- Add shared SYS (90–180 mmHg) and DIA (50–100 mmHg) limits for ART and NIBP in standalone Anaesth and linked V3 Simulation. ART uses the displayed measurements and its visibility gate. NIBP evaluates completed readings only. Low SYS uses the existing critical escalation; high SYS and both DIA directions are warnings.
- Open the existing limits dialog on Main (HR, MAP, SpO₂). CVS adds SYS and DIA, and Resp contains SpO₂. Tabs reference the same settings. Empty groups stay hidden. Existing valid preferences retain their values.
- Preserve independent edits when the instructor publishes first. Instructor changes win conflicts on a whole pair. Preserve the thresholds used for a completed cuff locally across refresh, without saving or sending alarm state.
- Start a new room with matching clients and worker for the new ten-field schema. No changes to the other simulator products, legacy Teaching or V2 alarm controls.

## 1.3.1.24 — Anaesth V3 pause and local waveform freeze (28 December 2026)

- Only the instructor can pause or resume a linked simulation. The candidate still pauses automatically when the instructor is unavailable and follows the latest confirmed state on reconnect.
- Either role can freeze its own ECG, ART, pleth, capnogram and BIS trend without stopping the clock, patient transitions, drug effects, measurements or alarms. Releasing Freeze does not resume a paused simulation.
- Keep standalone, Teaching and V2 behaviour unchanged. No new session commands or changes to the engines.

## 1.3.1.23 — Anaesth V3 instructor display recovery (28 December 2026)

- Restore the instructor's Inv BP, BIS, Temp and EtCO₂ visibility after a same-tab refresh, using the candidate's existing local recovery path. Keep each role's selections separate for the same room and reset generation.
- Restore switches without replaying actions or sending commands. Leave BIS readings, patient state, alarm behaviour and the candidate's recovery unchanged.

## 1.3.1.22 — Anaesth V3 alarm limits (28 December 2026)

- Use a single catalogue for alarm sliders, defaults, saved preferences and V3 limit validation and merging. No new alarms or changes to the existing ranges.
- Share only HR, MAP and SpO₂ low/high limits in linked Simulation. Either monitor can edit them. The instructor publishes the accepted pairs; its edit takes priority on a conflicting pair.
- Restore the room's limits on refresh. Keep alarm evaluation, silence, sound and the dialog local. Limit changes do not change the patient or ventilator revision.

## 1.3.1.21 — Anaesth V3 TOF observations (27 December 2026)

- Relay candidate TOF presses and completed count/ratio to the instructor only. Show an amber instructor border for two seconds on receipt of a fresh press. Instructor measurements stay private.
- Restore the last completed TOF display on refresh in the same tab, without repeating stimulation or the cue. A reset or new simulation clears the reading. The 1.8-second measurement, physiology and logging are unchanged.

## 1.3.1.20 — NIBP cycle timing and manual readings (27 December 2026)

- Run the NIBP countdown and automatic interval on simulation time. Pause holds the countdown; speed changes affect only the remaining time. Keep the eight-second cuff measurement on real time.
- Hold anywhere on the NIBP tile or select STAT for one reading without changing the interval or next deadline. If a cycle falls due during that reading, start it once the cuff is free.

## 1.3.1.19 — Anaesth V3 NIBP and candidate speed (27 December 2026)

- Either linked monitor can request STAT, a 2/3/5-minute cycle or Off. One instructor sample drives both cuffs and the completed systolic, diastolic and MAP values. Reattachment restores the active cuff, last result and next due time. Only completed readings feed the local NIBP alarm source.
- Show a shrinking horizontal bar at the bottom of the NIBP tile between automatic readings. Preserve the existing wall-time intervals, cuff timing, long press and STAT behaviour.
- Disable the V3 candidate speed selector only. The instructor retains control and the follower still receives the selected speed.

## 1.3.1.18 — Online updates, BIS recovery and monitor alignment (27 December 2026)

- Serve online pages and assets with no-store. Use the verified offline shell only on network failure. The version label offers a reload when a newer release is available, without interrupting an active simulation.
- Wait for verified linked state before displaying BIS. Recover each role's local sample, with a bounded instructor index in the existing checkpoint for new tabs. Do not retain it across reset. Avoid an initial zero gas reading overwriting restored depth. No changes to the BIS model or HR transitions.
- Align waveform and numeric rows using the same grid and padding, fit the display to the available width and preserve the full monitor height on tablet. Keep the existing minimum of three slots.

## 1.3.1.17 — Anaesth Simulation: candidate transitions and BIS recovery (26 December 2026)

- Start linked vital-sign transitions before rendering the new target. Retarget from the current interpolated value. Keep the instructor HR dial on its target and avoid restarting a transition for unrelated settings.
- Restore the candidate's last BIS index and display in the same tab, room and reset generation. Protect a recovered reading from a provisional awake frame until the first normal sample. If a candidate has no saved reading, initialise BIS from the current effective depth.
- No changes to the relay, physiology or monitor selections. Testing and build deferred at the user's request.

- Build correction (27 December 2026): update the EDUMON regression check to distinguish linked ventilator targets from unlinked effective values in both views. No runtime or version change.

## 1.3.1.16 — Anaesth Simulation: HR target, bronchospasm and candidate refresh (26 December 2026)

- Keep the instructor HR dial on its target during a transition. Preserve nested patient settings and edit the target without copying interpolated values back into the room.
- Use effective expiratory resistance for capnogram shape and the existing resistive pressure projection for the additional volume-mode peak pressure. Retain the normal baseline, pressure-controlled settings and VG limit. No changes to the intervention relay or core physiology.
- Restore candidate monitoring choices and the most recent BIS sample in the same tab, room and reset generation. Start a new trend segment; do not replay actions or restore old waveforms. Keep local EtSevo startup from overwriting the instructor's depth.
- Add V3 regression cases for the target display, obstruction response and local recovery.

## 1.3.1.15 — Anaesth Simulation FiSevo only (26 December 2026)

- Share inspired sevoflurane (0–8% in 0.1% increments) through the existing instructor-approved settings relay. The candidate slider previews the last request; only the confirmed setpoint drives the local model. Rejoining restores the confirmed FiSevo.
- Keep the setpoint separate from patient transitions. No changes to EtSevo, MAC, physiology, other controls or other modes.

## 1.3.1.14 — Anaesth Simulation Drugs and Events (26 December 2026, untested branch)

- Step 3 connects the original Actions panel to the V3 room. The instructor checks the pinned Anaesth/all catalogue, candidate access and running instance before committing an intervention. Both local runtimes use the accepted simulation timestamp and unique press ID.
- Add checkpoint import for active effects, overlapping doses, ongoing toggles, selected levels, release tails and room-specific event permissions. Keep a committed suffix for recovery after a lost response. Instructor reset fences old actions; manual overrides use the same queue.
- Keep the existing transport, ventilator relay, layout, local clinical calculations and other modes. Display controls, scenario automation and full clock/physiology recovery are outside Step 3.
- No tests, build, preview or deployment performed. See [V3 architecture](SESSION_ARCHITECTURE_V3.md) and [synchronisation matrix](SESSION_SYNCHRONISATION_MATRIX.md).

## 1.3.1.13 — Anaesth Simulation intervention transport (2026-12-26)

- Added an opt-in V3 command exchange on the existing online room connection. Either participant can propose an inert test command. The instructor decides in order, and the room stores the result before acknowledgement. Each client applies accepted records in sequence, separately from ventilator settings.
- Added tests for lost replies, repeated presses, stale settings, duplicate IDs, rejected payloads, ordering gaps, reset, storage failure, restart, replacement, expiry, queue limits and ventilator mode boundaries.
- No production adapter, clinical action or simulator reset is connected. The GUI, local engines, other session modes and offline paths are unchanged. See [V3 architecture](SESSION_ARCHITECTURE_V3.md) and [synchronisation matrix](SESSION_SYNCHRONISATION_MATRIX.md).

## 1.3.1.12 — Direct Simulation candidate entry (2026-12-26)

- Anaesth Simulation invitations open the candidate monitor without a name or confirmation. The same link works until expiry, replacement or session end. Only the most recent candidate connection remains active.
- A refreshed monitor can resume after a presence timeout. Added checks for repeat entry, stale claims, revocation and expiry. No simulator or other mode changes.

## 1.3.1.11 — Actions-only Anaesth Simulation candidate panel (2026-12-26)

- Show only Actions in the connected candidate's Controls panel. Hide Patient, Physio, Teaching and profile shortcuts. Keep the instructor and Standalone workspaces, ventilator bar, engines and connection behaviour unchanged.

## 1.3.1.10 — Restore the v1.3.1.00 Anaesth interface (2026-12-26)

- Removed the alternate candidate controls, duplicated ventilator, instructor tab filtering and V3-only locks. Restored the original shared workspace, ventilator layout, top bar and hardware controls. The connection retains its status and Lobby link.
- The original controls relay candidate ventilator input through V3 without disabling the slider. Rapid input is coalesced; the instructor remains authoritative. Drugs and Events work locally, without new network commands.
- Added real route render checks for all three roles and rapid input regression tests. No changes to simulation engines, physiology, drug effects, ventilation calculations, alarms or offline infrastructure.

## 1.3.1.09 — Anaesth candidate ventilator and Controls (2026-12-26)

- Restored the full mode-dependent ventilator bar and candidate Controls on mobile and desktop. The compact strip scrolls on narrow screens. Both views share a single pending request.
- Candidate mode and setting requests now use the instructor's existing control conversions. The room rejects stale edits, invalid values and settings unavailable in the active mode.
- Added workspace rendering, mode switching, two-client and invalid request tests. No changes to engines, physiology, drug effects, ventilation calculations, alarms, offline hosting or deployment configuration.

## 1.3.1.08 — Two-way Anaesth Simulation settings (2026-12-26)

- A connected candidate can request FiO₂ and PEEP changes. The instructor applies a current request and sends the authoritative settings back to the candidate. A newer instructor edit takes precedence.
- Show a pending state while awaiting the instructor. The candidate cannot publish patient snapshots, pause the simulation, change the speed or edit other settings. A new instructor connection invalidates outstanding requests.
- Added real Worker, two-client, conflict, retry, disconnect and control-rendering regressions. No engine, physiology, drug, ventilation, alarm, offline or deployment configuration changes.

## 1.3.1.07 — Production instructor key loading (2026-12-25)

- The deployed Worker still reported V3-AUTH on the initial room lookup. Prefetch public ES256 signing keys in Cloudflare Workers Builds on main. Keep runtime lookup for new keys and for local builds; do not use browser-supplied keys.
- Differentiate an unavailable key load from a failure with bundled keys. Test signed instructor room creation without Worker network access. No change to branch previews, offline hosting, simulation engines or candidate permissions.
- Rebuild production when revoking or rotating project signing keys so the Worker no longer trusts retired keys.

## 1.3.1.06 — Instructor verification for online Anaesth (2026-12-25)

- The signed-in lobby reproduced V3-AUTH during room lookup. The Worker now verifies the existing Supabase session token via the project's public keys, without passing the instructor token to a second account lookup.
- Check the signed identity, issuer, audience, role, expiry, email and non-anonymous status. Local verification accepts an otherwise valid token until expiry, rather than checking revocation on every call.
- Exercise the real verification library with locally signed test tokens and rejected claims. No changes to the engines, offline work, candidate controls or deployment settings.

## 1.3.1.05 — Anaesth Simulation startup (2026-12-25)

- Identify the Worker's instructor verification request explicitly and retry one upstream 5xx within the same eight-second deadline. Keep rejected accounts blocked. Do not retry room writes.
- Separate account verification, room access and missing room configuration errors. Worker warnings contain no credentials or room identifiers.
- Test transient recovery, malformed and unavailable authentication responses, and room service failures. No changes to the engines, candidate permissions, offline work or deployment configuration.

## 1.3.1.04 — Anaesth Simulation connection (2026-12-25)

- Home → Simulation now opens a connected Anaesth monitor on each device. The instructor shares manual patient settings, transition duration, pause and speed. The candidate is read-only for this connection test.
- A repeat submission cannot add a second candidate. Reconnects use the same tab claim; the instructor page restores the last accepted settings and invalidates the previous writer. The candidate pauses during an interruption.
- Added Worker, client retry and reconnect tests. Existing Teaching, local engines, V2, offline policy and deployment settings are unchanged.
- Follow-up: investigate Teaching drugs/events in both directions. V3 candidate interventions, laser, full state checkpoints and additional displays are not part of this increment.

## 1.3.1.03 — Teaching candidate presence (2026-12-25)

- Concurrent session discovery and joining share a single anonymous identity. Repeated submissions share the active join; failed attempts can be retried.
- The in-simulator instructor roster counts candidates after their first heartbeat. Established candidates remain visible offline, even if names match. Both counts and live badges use one clock and a 30-second cutoff.
- Added teaching join and presence regressions. No database cleanup, changes to V3 rooms or changes to the simulation engines.

## 1.3.1.02 — Online Anaesth joining (2026-12-25)

- Home → Simulation → Anaesth supports instructor-verified room creation, a single-use link or QR invitation and one named candidate. The instructor can replace the invitation or end the room.
- A dedicated Cloudflare Durable Object tracks membership only. Patient synchronisation and live displays are pending. Existing engines, Teaching, V2, offline caching and branch preview settings are unchanged.
- Added real local Worker and storage tests and browser invitation checks. See [the two-device test](SESSION_ARCHITECTURE_V3.md#two-device-test).

## 1.3.1.01 — Instructor authentication (2026-12-25)

- Home and Studio share instructor sign-in and email recovery. Studio 0.13.1 shows the account action in its header and the sign-in form in the workspace.
- Existing passwords can be shorter than eight characters. New passwords require eight or more characters.
- Recovery requires a verified recovery session, handles unusable links, and signs out after a password change. The email link returns to the same origin as account confirmation.
- Added account and recovery regressions. Simulation engines and offline and deployment configuration are unchanged.

## 1.3.1.00 — Session management V3 (2026-12-25)

- MV and EDUMON now show 1.3.1.00. The home page offers Standalone, Simulation, Classroom and Remote with the existing instructor account and simulator routes.
- Simulation supports local planning for independent read-only displays. Classroom supports eligible case selection and standalone rehearsal. The new live coordinator and roster feed are pending.
- Remote uses the existing assignment and MCQ workflow. The current run shows a local score based on the first answer to each keyed MCQ, including endpoint questions. No assessment timer or score upload.
- Added session policy and scoring regressions. Existing engines, offline hosting and deployment settings remain unchanged. See [session architecture](SESSION_ARCHITECTURE_V3.md).

## 1.3.0.38 — Online Anaesth v2: candidate invitation and recovery (2026-12-25)

- Both MV and EDUMON: 1.3.0.38. The opt-in Anaesth v2 panel now issues a room-specific candidate URL and QR code. No WebRTC exchange or manually entered WebSocket address. One connection per role; replacement fences the previous socket without resetting the patient.
- The Worker verifies the credential, strips untrusted role/proof headers and forwards only the candidate digest. The room persists the digest and 12-hour expiry before replying privately to the instructor. Rotation invalidates the previous link and disconnects its candidate.
- Candidate reload uses tab-scoped storage. Reconnection, visibility and network events use fresh canonical snapshots and read-only liveness checks, not command replay. V2 excludes legacy teaching/scenario recovery and local patient/action controls; the monitor follows the cloud clock.
- Regression coverage: grant scope/expiry, recovery, stale sockets, command deduplication, browser wake/retry and authority isolation. No change to offline hosting, deployment previews, v1 routes or the checkpoint schema. See [v2 implementation status](docs/SESSION_ENGINE_V2_IMPLEMENTATION_STATUS.md) for scope and device checks.

## 1.3.0.37 — Verify offline readiness and clarify reconnection (2026-11-08)

- User confirmed the failed offline reconnect used an online candidate link. Clearly label internet-required links versus manual offers/answers, add a manual-pairing switch that clears the old link, and provide actionable link-network errors even when Wi-Fi keeps navigator.onLine true. Add a copy button for generated manual text.
- Offline readiness now requires complete assets, a controlling worker, and a same-origin cache-only page probe with the expected build identity. An uncontrolled first-load tab is prompted to finish setup with a normal online reload, disabled during a connected session. No automatic reload, activation, session deletion or checkpoint changes.
- Explain per-browser/per-device preparation and normal reload versus force-refresh bypass. The reported physical offline reload failure is not yet reproduced; these changes tighten verification rather than asserting its cause.
- Both products: 1.3.0.37. Tests cover cache-only probes, missing controller/cache/build mismatch, and failed online-link exchange. Real browser readiness observed on 1.3.0.36; offline network disconnection requires user verification.


## 1.3.0.36 — Fix offline preparation on Cloudflare (2026-11-08)

- Production verification identified Cloudflare's HTTP 307 canonical redirect from the versioned `.html` shell to its extensionless URL. The offline downloader previously rejected all redirects, failing installation despite correct asset checksums.
- Follow canonical redirects, require a same-origin final response and verify the exact manifest checksum. Cache a fresh response without redirect metadata so offline navigation can reuse it safely. Existing sessions/checkpoints are untouched.
- Regression coverage now simulates the production HTML redirect, checks offline response headers/redirect metadata, and rejects cross-origin or checksum-invalid responses while preserving the active build. Both products: 1.3.0.36.


## 1.3.0.35 — Offline app shell and local reload recovery (2026-11-07)

- Opening the Anaesth v2 pilot prepares a verified offline shell, including lazy assets, on each device. Availability is shown explicitly; simulator routes reload from that complete build offline. API/auth/pairing/library responses are never cached.
- Updates wait for all open app tabs to close, preserving running sessions. Build-specific shell URLs and content hashes prevent mixed-deployment caches. Incomplete caches can be repaired online with Check offline availability.
- Remember only the last successful local role/session ID, never credentials or pairing text. Instructor reload selects that saved session; Connect restores its IndexedDB checkpoint paused (allow 15 seconds for the old ownership lease). Candidates remain candidates and need fresh pairing after reload.
- Offline reconnection still requires manual offer/answer exchange. Automatic links need internet; offline instructions and errors explain this. Offline shell availability does not make cloud sessions or online content libraries available offline. Site data must be retained.
- Both MV and EDUMON: 1.3.0.35. Automated shell/cache and IndexedDB recovery regressions; physical offline-browser verification remains required.


## 1.3.0.34 — Automatic local candidate pairing (2026-11-07)

- Local instructors can create a five-minute, single-candidate link. Candidates open/paste the link and Connect; offer/answer exchange is automatic.
- A separate short-lived Cloudflare Durable Object stores only connection descriptions, with separate random owner/candidate capabilities, expiry and cleanup. Simulation authority, checkpoints and commands remain local/direct peer-to-peer. Internet is required for automatic pairing/re-pairing, not for an established LAN connection.
- Manual offline pairing remains supported; invalid/incomplete/wrong-direction text now produces actionable errors. No Cloudflare branch preview configuration added.
- Both MV and EDUMON versions: 1.3.0.34. Automated regression/build verification; real two-device browser verification remains required.


This file is the cross-thread source of truth for incremental code changes made to the loppjuSIM repository.

## Change policy

- Add an entry here for every merged implementation change, regardless of which ChatGPT/project thread initiated it.
- Keep the newest change first.
- For each implementation change, increment both **LoppjuSIM-MV** (`src/appVersion.ts`) and **LoppjuSIM-Anaesth / EDUMON** (`src/edumon/appVersion.ts`) by **0.0.0.1** unless an explicit release/version instruction overrides this policy.
- Record the resulting versions in the entry so changes can be correlated with diagnostics and deployed builds.
- Prefer one concise entry per merged change/PR, including the behavioural change and any important architectural rule introduced.

---

## 1.3.0.33 — 2026-11-06 (experimental local peer pairing)
- Added manual WebRTC offer/answer pairing for one instructor and one candidate. No external signalling, STUN or TURN service is configured; a reachable local network is required.
- Instructor owns the existing IndexedDB-backed runtime and clock. Candidate uses canonical snapshots and authenticated candidate-only commands, with shared adapter authorization and retained command receipts.
- Re-pairing replaces the old connection without recreating the runtime. Instructor recovery remains paused; candidate cannot promote itself or control the clock. Sessions created before this version need a new local session ID for pairing.
- Both product versions are 1.3.0.33. Automated wire/authentication/re-pairing tests use a WebRTC test double; real two-device ICE/network behaviour remains for manual verification. Offline app loading, QR exchange, automatic reconnect and production catalogue downloads remain pending.

## 1.3.0.32 — 2026-11-06 (experimental browser-local authority)
- Added Local / Cloud host selection in the Anaesth v2 panel. Local uses the shared engine, a built-in pilot catalogue and IndexedDB checkpoints; no simulation network connection is opened.
- Local checkpoints retain pinned definitions and clock settings. Recovery pauses time, leases prevent concurrent tab writers, and hidden tabs pause. Reconnect with the same session ID after the previous 15-second lease expires.
- Added IndexedDB-backed regression coverage (fake-indexeddb) for ownership, HR alarms, drug deduplication, recovery and suspension. Browser/device validation remains outstanding.
- Both products advance to 1.3.0.32. Local mode currently runs on the main thread and is single-browser only; downloaded production catalogues, offline application loading and LAN transport remain pending.

## 1.3.0.31 — 2026-11-06 (shared Anaesth v2 session foundation)
- Extracted the existing Anaesth adapter setup, initial patient, monitor/effect projection and public catalogue projection into `src/session-v2/anaesthSession.mjs` for reuse by future local authority.
- Cloudflare now consumes these shared functions. Its authentication, clock scheduling, checkpoint persistence, recovery and wire format remain unchanged; v1 is unaffected.
- Added an offline setup/projection regression covering the HR transition/alarm relationship, active drug effects, checkpoint preservation and restoration. Existing Cloudflare integration tests continue to cover the extracted path.
- Both application versions are **1.3.0.31**. This is an extraction only: browser-local authority and offline pairing are still pending.

## 2026-11-02 — Autosave shared Drug & Event library

**Versions after change**

- LoppjuSIM-MV: `0.83.0.84` (from `0.83.0.83`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.45` (from `1.2.8.44`)

**Changes**

- Added local-first autosave to the shared **Drug & Event Library Editor** so definition fields and declarative effect rows are persisted without requiring the manual Save button.
- Every edit is written immediately to a browser recovery draft. Once an action has a valid lowercase ID and a name, changes are debounced to the shared action library after 1.5 seconds of inactivity.
- Failed cloud autosaves retain the local draft and automatically retry after 5 seconds; the editor shows pending, saving, saved, local-only and retrying states.
- New drugs/events begin autosaving as soon as their ID and name become valid. Duplicate IDs are blocked from autosaving so creating a new action cannot silently overwrite an existing definition.
- The manual control remains as **Save now**, providing an explicit immediate flush in addition to autosave. Successful saves clear the matching recovery draft; deletion also clears its local draft.
- No Supabase schema change was required; autosave uses the existing `saveEdusimAction()` upsert pathway and shared runtime action cache.

**Architectural rule**

> Shared authoring editors should be local-first: every edit must have an immediate recoverable local representation, while valid authoring state is asynchronously persisted to the durable shared library. A transient cloud failure must never discard the editor's current work, and manual Save should remain an explicit flush rather than the sole persistence mechanism.

## 2026-11-02 — Informative manual-trigger destination labels

**Versions after change**

- LoppjuSIM-MV: `0.83.0.83` (from `0.83.0.82`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.44` (from `1.2.8.43`)

**Changes**

- Replaced the generic Manual trigger `Available` status with an informative destination label.
- A single branch now displays `Available → <destination stage>` using the authored target label.
- A simple sequential manual advance displays `Available → Stage N` (or `Scenario complete` at the end).
- Multiple manual branches display `Available → choose a path below`, with each path retaining its own destination row.
- Unavailable manual transitions continue to display only `Not available`.

**Architectural rule**

> Scenario runtime trigger rows should expose the consequence of an available transition wherever that destination is already known, rather than presenting availability without routing context.

## 2026-11-01 — Clear EDUMON monitor histories on simulation reset

**Versions after change**

- LoppjuSIM-MV: `0.83.0.82` (from `0.83.0.81`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.43` (from `1.2.8.42`)

**Changes**

- BIS now clears its 60-second trend point history, lag/inertia state, jitter state and local simulation clock on the shared simulation-reset event.
- Capnography now clears its rolling waveform history, respiratory runtime, capnogram state and local simulation clock on reset.
- Restart Scenario therefore begins auxiliary monitor histories from a clean baseline before Stage 1 is applied, rather than retaining data from the previous scenario run.

**Architectural rule**

> Product/component-local rolling histories and dynamic monitor runtimes are transient simulation state. They must subscribe to the shared reset lifecycle and be cleared whenever the simulator or active scenario is cleanly restarted.

## 2026-11-01 — Explicit session recovery and clean scenario restart

**Versions after change**

- LoppjuSIM-MV: `0.83.0.81` (from `0.83.0.80`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.42` (from `1.2.8.41`)

**Changes**

- Instructor sessions are no longer silently resumed after a page refresh/reload. When an active recoverable instructor session is found, the shared simulator shell asks whether to **Continue existing session** or **Start new session**.
- Continuing reclaims the same instructor session, key and participants and allows the existing persisted scenario/runtime state to continue. Starting new explicitly retires the previous session, clears recovered scenario/transient simulator state, restores clean product defaults and opens the normal Sessions workflow.
- Candidate recovery remains automatic/explicit through the existing candidate join/rejoin flow and is not offered a new-session choice.
- **Restart scenario** is now a clean clinical restart inside the same live session: the current scenario definition is retained, the old scenario runtime and persisted stage are stopped, ActionRuntime/active effects and product transient state are cleared, product defaults are restored, then Stage 1 of the same scenario is started again.
- Restarting does not terminate or recreate the surrounding Simulation/Teaching session, change its key, or disconnect candidates.
- A durable `scenario.restarted` Session Log boundary is written for each clean restart. The normal Session Log and CSV projection show the restarted run from that boundary onward, while earlier database rows remain retained for future audit/debrief rather than being physically deleted.

**Architectural rule**

> Instructor session recovery after reload must be explicit rather than automatic. Restarting a scenario creates a new clean scenario run within the same live session: prior transient physiology/effects must not leak into the restarted run, and the normal log projection must not mix prior-run entries with the new run even though durable historical rows remain available.

## 2026-11-01 — Expanded Anaesth Scenario Studio stage transitions

**Versions after change**

- LoppjuSIM-MV: `0.83.0.80` (from `0.83.0.79`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.41` (from `1.2.8.40`)

**Changes**

- Expanded Anaesth Scenario Studio transition support from the original five top-level monitor values to the full numeric Anaesth setting registry, including Depth of Anaesthesia, FiSevo, respiratory mechanics, metabolic inputs and numeric ventilator settings.
- Kept discrete/select and boolean state changes immediate; rhythm, sex, ventilation mode and monitoring toggles are not numerically interpolated.
- Replaced the EDUMON runtime's top-level-key transition loop with registry/path-driven interpolation so nested patient values such as `anaestheticGases.fiSevoPercent`, respiratory mechanics and ventilator settings can use the normal stage default transition and per-parameter overrides.
- Depth of Anaesthesia can now transition over time (for example 5 → 2 over 30 seconds). The runtime carries the effective depth progressively while the associated HR, arterial-pressure and spontaneous-respiratory effects transition over the same interval rather than jumping to the final physiology immediately.
- The Anaesth controls surface now receives the effective transitioning patient state, so the visible DOA/physiology controls follow the running transition rather than displaying only the final target state.
- Scenario ventilation application now recalculates effective RR/VT when spontaneous breathing or compliance changes as well as when ventilator settings change. Derived RR/VT transitions inherit the relevant driving parameter's override duration.
- ICU retains its existing explicitly declared transition set; this change deliberately broadens only the Anaesth product contract.

**Architectural rule**

> Scenario transition capability is declared by the product registry and executed by snapshot path, not by a hard-coded list of top-level patient fields. Derived physiology affected by a transitioning clinical input must evolve on the same simulation-time transition rather than jumping ahead of the input state.

## 2026-11-01 — Full PHYSIO domain colour treatment

**Versions after change**

- LoppjuSIM-MV: `0.83.0.79` (from `0.83.0.78`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.40` (from `1.2.8.39`)

**Changes**

- Extended PHYSIO colour coding to match the PATIENT panel convention rather than colouring only the subsection headings.
- **Respiratory / gas exchange** now uses blue for the heading, parameter labels/values, slider tracks and slider thumbs.
- **Anaesthetic physiology** now uses yellow for the heading, parameter labels/values, slider tracks and slider thumbs.
- The panel background/layout remains neutral; the colour is carried by the domain controls themselves.

**Architectural rule**

> PHYSIO domain colouring should use the same control-level accent mechanism as PATIENT signal families: section identity, labels, values and interactive range controls share one domain accent without changing physiology or control semantics.

## 2026-11-01 — PHYSIO section colour coding

**Versions after change**

- LoppjuSIM-MV: `0.83.0.78` (from `0.83.0.77`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.39` (from `1.2.8.38`)

**Changes**

- Added a blue visual treatment to the **Respiratory / gas exchange** heading in the PHYSIO panel.
- Added a yellow visual treatment to the **Anaesthetic physiology** heading in the PHYSIO panel.
- The colour coding is limited to section identity; existing signal-specific control/slider accent colours remain unchanged.

**Architectural rule**

> PHYSIO domain colour coding is presentation-only. It must not change the underlying signal-family styling, physiology state or control behaviour.

## 2026-11-01 — Scenario-controlled Anaesth monitoring displays

**Versions after change**

- LoppjuSIM-MV: `0.83.0.77` (from `0.83.0.76`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.38` (from `1.2.8.37`)

**Changes**

- Added a dedicated **Monitoring** section to Anaesth Scenario Studio with stage controls for invasive blood pressure, BIS, EtCO₂/capnography and temperature.
- Monitoring controls use the normal sparse stage-application model: each monitor has its own Apply checkbox, and unapplied monitor state persists across stage transitions.
- Existing/legacy scenarios do not automatically apply monitoring controls, preventing an older stage from unexpectedly switching monitor sources off merely by being opened or run.
- Scenario-applied monitoring changes use the same canonical ActionRuntime monitor-display capability IDs as the live Anaesth Monitoring panel, so the visible monitor surface, action-toggle state and alarm-source eligibility remain aligned.
- Monitoring configuration is stored separately from patient physiology in the Anaesth scenario snapshot.

**Architectural rule**

> Monitoring modality/display configuration is scenario-addressable device state, not patient physiology. Scenario stages must drive the same monitor-display capability/ActionRuntime pathway as the live simulator controls, and sparse application must preserve any monitor state not explicitly applied by that stage.

## 2026-11-01 — Dedicated Monitoring section in Actions

**Versions after change**

- LoppjuSIM-MV: `0.83.0.76` (from `0.83.0.75`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.37` (from `1.2.8.36`)

**Changes**

- Added **Monitoring** as a third top-level collapsible section in the ACTIONS panel alongside Drugs and Events.
- Moved the display-only invasive BP, BIS and temperature controls out of Events into Monitoring without changing their ActionRuntime, candidate-permission or instructor-only semantics.
- Moved the EtCO₂/capnography control into the same Monitoring section and renamed its visible control label from `Capno` to `EtCO₂`.
- The clinical Events section now contains only patient/physiological events (Anaesthesia, Cardiovascular and Respiratory).
- Instructor-only monitor-display controls remain grouped separately inside Monitoring and continue to affect only the instructor display.

**Architectural rule**

> Monitoring modality/display controls are device/observation configuration, not physiological events. They belong in a dedicated Monitoring surface while continuing to use the existing monitor-display capability and ActionRuntime pathways so alarm eligibility and session permissions remain unchanged.

## 2026-11-01 — Restart active scenario from shared simulation controls

**Versions after change**

- LoppjuSIM-MV: `0.83.0.75` (from `0.83.0.74`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.36` (from `1.2.8.35`)

**Changes**

- Extended the shared long-press **Pause Simulation** control so an active scenario exposes a new **Restart scenario** action above **Reset simulation**.
- Restart re-runs the same active scenario from Stage 1 at the current simulation time without ending the surrounding Simulation/Teaching session, changing the session key, or disconnecting candidates.
- Full **Reset simulation** remains a separate operation that clears scenario/transient simulator state and restores product defaults while preserving the active session according to the current session/scenario lifecycle contract.
- When no scenario runtime is active, the long-press dialog shows only Reset simulation and Cancel.
- Made the Pause/Resume Simulation control non-selectable on touch and disabled the iOS touch callout so long-press gestures do not select the control text.

**Architectural rule**

> Scenario restart, simulator reset and session termination are separate lifecycle operations. Restarting a scenario restarts only the scenario runtime at Stage 1; it must not terminate or recreate the live session. Shared long-press controls should remain touch-safe and must not rely on native text selection behavior.

## 2026-11-01 — Mobile simulator back-navigation guard and DOA slider override

**Versions after change**

- LoppjuSIM-MV: `0.83.0.74` (from `0.83.0.73`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.35` (from `1.2.8.34`)

**Changes**

- Added a simulator-route history guard so browser back actions and mobile edge-swipe back gestures do not navigate away from an active MV, Anaesth or ITU simulator page; explicit in-app navigation remains available.
- Manual Anaesth Depth of Anaesthesia adjustment now supersedes the active `anaesthesia.hypnoticEffect` before applying the selected depth, so the displayed effective depth and the requested slider step remain aligned instead of retaining a hidden propofol/hypnotic contribution.
- The DOA range control is automatically marked as a dedicated interaction target and receives a 44 px coarse-pointer touch area on mobile/tablet layouts.
- Browser gesture handling is disabled on the DOA slider itself so horizontal slider movement is reserved for the clinical control rather than browser navigation.

**Architectural rule**

> A manual physiology control that displays a derived/effective value must supersede the transient ActionEffect target responsible for that value before applying the manual setting. Simulator routes should protect active sessions from accidental browser-history navigation while preserving explicit application navigation.

## 2026-11-01 — Reference artwork for shared patient eye indicator

**Versions after change**

- LoppjuSIM-MV: `0.83.0.73` (from `0.83.0.72`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.34` (from `1.2.8.33`)

**Changes**

- Replaced the generated SVG eye artwork with the supplied three-state paired-eye reference artwork: open, half-closed and closed.
- Preserved the existing Anaesth physiology mapping from `effectiveAnaestheticDepth()`: depth 5 open, depth 4 half-closed, depths 1–3 closed.
- Kept the shared Anaesth/ITU patient-eye appearance state and independent pupil diameter/reactivity fields for future neurological pupil modelling.
- Aligned the eye indicator to the far left of the monitor display-action strip and sized the artwork to the same 48 px height as the alarm-silence hardware control.

**Architectural rule**

> Patient eye appearance remains a shared physiology-driven component. Presentation artwork may change independently of the shared physiological state API and its future pupil-state extensions.

## 2026-11-01 — Mode-aware Anaesth Scenario Studio ventilation controls

**Versions after change**

- LoppjuSIM-MV: `0.83.0.72` (from `0.83.0.71`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.33` (from `1.2.8.32`)

**Changes**

- Anaesth Scenario Studio now shows only ventilation controls that are clinically applicable to the selected ventilation mode.
- Manual shows FiO₂ and PEEP only; VC-AC shows mandatory volume-control settings; PC-AC shows mandatory pressure-control settings; PSV shows pressure support and ETS; SIMV modes additionally expose pressure support, ETS and sync window; VG-PC exposes VT target and pressure limit.
- Changing ventilation mode updates the visible control set immediately.
- Hidden mode-inapplicable settings remain preserved in the scenario snapshot so switching modes does not destroy previously authored values.

**Architectural rule**

> Scenario Studio should expose the same mode-dependent device controls as the simulator. Controls that cannot affect the selected device mode should not be presented as active authoring parameters, while their stored values may be retained for reversible mode switching.

## 2026-11-01 — Shared patient eye indicator for Anaesth and ITU

**Versions after change**

- LoppjuSIM-MV: `0.83.0.71` (unchanged by this PR)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.32` (from `1.2.8.31`)

**Changes**

- Added a shared paired-eye patient appearance component and placed it at the left of the monitor display-action strip, before the laser pointer, freeze and alarm-silence controls.
- The same shared component is available in both loppjuSIM-Anaesth and loppjuSIM-ITU.
- In Anaesth, eyelid state is driven from `effectiveAnaestheticDepth()` rather than BIS: depth 5 shows open eyes, depth 4 half-closed eyes, and depths 1–3 closed eyes.
- This means volatile and IV hypnotic effects that alter effective anaesthetic depth also alter the patient's visual eye state without depending on BIS lag or measurement noise.
- ITU currently defaults to open eyes until an ITU-specific consciousness/sedation model is connected.
- The shared appearance state includes independent left/right pupil diameter and pupil reactivity fields so future ITU neurological modelling can support anisocoria, miosis, mydriasis and fixed/non-reactive pupils without replacing the eye component.

**Architectural rule**

> Patient appearance should reflect simulated patient physiology rather than a downstream monitor measurement. Shared visual patient-state components should expose product-neutral appearance state so Anaesth and ITU can drive them from their own physiology models.

## 2026-10-31 — Anaesth Scenario Studio gas/ventilation registry and physiology-aware stage application

**Versions after change**

- LoppjuSIM-MV: `0.83.0.71` (from `0.83.0.70`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.31` (from `1.2.8.30`)

**Changes**

- Added inspired sevoflurane (`FiSevo`) to the Anaesthesia section of the Anaesth Scenario Studio registry.
- Added an Anaesth-only **Ventilation** section exposing the current monitor ventilator controls: mode, FiO₂, PEEP, set RR, VT, inspiratory time, inspiratory flow, plateau, pressure control, VG pressure limit, pressure support, termination sensitivity and SIMV sync window.
- FiO₂ is presented in Studio as the clinical 21–100% value while remaining stored internally as the canonical 0.21–1.00 fraction.
- Scenario-applied depth of anaesthesia and anaesthetic haemodynamic response now pass through `applyAnaestheticDepthEffects`, so changes affect HR, arterial pressure and spontaneous respiratory drive as well as BIS/depth-dependent displays.
- If a stage explicitly supplies haemodynamic/respiratory baseline values together with DOA, those values are used as the new response baseline before the depth effect is applied, preserving reversible non-compounding anaesthetic physiology.
- Scenario-applied ventilator controls now resolve effective RR/VT before entering the respiratory physiology engine, while FiO₂/PEEP and other canonical settings continue to feed the existing gas-exchange model.

**Architectural rule**

> Scenario Studio controls are declarative clinical inputs. Applying a scenario stage must use the same product physiology pathways as equivalent live simulator controls; Studio must not bypass derived physiology by writing display-facing state only.

## 2026-10-31 — Alarm source eligibility and event-based NIBP alarms

**Versions after change**

- LoppjuSIM-MV: `0.83.0.70` (from `0.83.0.69`)
- LoppjuSIM-Anaesth / EDUMON: `1.2.8.30` (from `1.2.8.29`)

**Changes**

- Added a shared alarm `eligible` predicate so a product can suppress an alarm when its monitor/sensor/source is not currently displayed or active, while leaving the underlying physiology intact.
- Alarm eligibility is resolved dynamically by the shared alarm controller and therefore applies consistently to lifecycle state, logging, audible priority and banner display.
- EDUMON invasive arterial-pressure alarms are now eligible only while invasive BP monitoring is displayed. Hiding/disabling the source suppresses and clears its alarm presentation.
- Added the same reusable display-capability mechanism for future BIS, capnography/EtCO2 and temperature alarm definitions.
- NIBP alarms are event-driven: a cuff alarm state changes only when a measurement completes. Starting a cuff cycle does not clear an existing NIBP alarm, and changing alarm limits does not retrospectively alarm on a retained cuff value; the next completed measurement determines the new state.
- NIBP uses the existing MAP low/high limits and reports distinct `LOW NIBP` / `HIGH NIBP` alarm sources.

**Architectural rule**

> Physiology may continue to exist internally when a monitor parameter is hidden, but alarm generation must be gated by the availability/display state of that monitoring source. Intermittent measurements such as NIBP are evaluated on measurement-completion events rather than as continuously sampled values.
