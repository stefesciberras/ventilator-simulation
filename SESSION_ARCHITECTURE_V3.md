# loppjuSIM session management V3

## 1.3.1.61 — Join Anaesth Simulation by code

The fixed tablet can bookmark [Join with code](/?sessionMode=simulation&join=1) on the same origin as the instructor. It can also reach this page from **Simulation → Join with code**. It needs internet, but no camera, clipboard, name or candidate account. This is not a Remote assignment code or an offline connection.

1. **Instructor:** Start a session. The [lobby](src/session-management/SimulationLobby.tsx) requests a six-character code separately from the QR and reusable link. If the code expires or fails to load, choose **Generate join code**. This does not replace the link or extend the session.
2. **Candidate:** Enter the code, ignoring case, and press **Join**. The tablet shows a request reference. A refresh while waiting restores that request. Only the room, random tab claim and reference are stored in the tab, never the typed code.
3. **Instructor:** Match the reference on the tablet with the one in the lobby and select **Approve candidate** or **Decline**. Keep the lobby open for approval. The candidate then enters the monitor through the normal V3 path. After approval, the tab retains only the room and claim. A same-tab refresh or wake does not require the code again.

The [gateway](worker/sessionV3Gateway.ts) verifies the instructor account for issuance and decisions. [Private directory operations](worker/sessionV3Codes.mjs) use separate named objects in the existing `SESSION_V3_ROOMS` namespace. A code reservation maps to a room, not a ticket. Collisions are rejected and retried. The gateway limits well-formed lookup attempts to 15 per minute per connecting IP, including tablets sharing a public address. No new bindings or database migrations are required.

The [room](worker/sessionV3Room.mjs) checks the active code again under its membership lock. Codes expire in five minutes or at session expiry, whichever is earlier. One request may wait at a time for up to 90 seconds, never beyond the code expiry. A decision must match the session, invitation revision and exact pending reference. A declined or cancelled request frees the slot. Neither a request nor its reference grants access to the monitor. Approval consumes the code and uses the same admission function as a link. A connected or resumable candidate cannot be displaced by a code. A QR or link join clears a pending request, as do invitation replacement and session end. The [regression](scripts/session-v3-join-regression.mjs) exercises these boundaries.

## 1.3.1.51 — Step 3E: Simulation verification

The [suspension check](scripts/session-v3-join-regression.mjs) holds the second follow response after the room has handled it and before the browser consumes it. Build #1269 reported one timer during cleanup. The old 50-turn wait could finish before the asynchronous response arrived. The request's abort timer was then still pending and the cleanup assertion hid the earlier failure. The test now waits for the response signal with a five-second test-only deadline, releases and drains the request on exit, and still checks that stale responses cannot restore a live connection or leave timers behind.

The [restricted-event check](scripts/session-v3-intervention-regression.mjs) runs independent Anaesth action runtimes against the same V3 room. The candidate cannot grant itself access. A restricted Bleeding command is declined until the instructor grants it. A lost follow reply and fresh candidate connection preserve the grant; start and stop each commit once. After instructor reattachment, revocation survives a fresh candidate connection and the next press is declined without advancing the clinical journal. These are checks of existing behaviour, not new permissions.

## 1.3.1.50 — One-way candidate display commands

The four local visibility switches from Step 8E remain independent. In linked Anaesth Simulation, the instructor can also issue a **Show** or **Hide** command under Actions → Monitoring → Candidate display. A command changes only the candidate's selected display. It does not change the instructor's monitor, grant an action, or change measurements or alarm rules. This is a live control, not a scripted stage.

- [Instructor channel](src/session-management/candidateDisplay.ts): the existing publish request discovers the target while a candidate monitor is active. The channel batches changes and retries a lost reply with the same revision. The panel highlights the last command accepted by the room, not a delivery receipt or a readback of local choices.
- [Room](worker/sessionV3Display.mjs): only the current instructor writer can publish the four allowed boolean changes. The room keeps the latest command per monitor and accepts only the next revision in the current target scope and reset generation. Replacement, departure and reset invalidate the target. An expired monitor lease alone does not erase the same claimant's commands.
- [Candidate](src/session-management/candidateMonitor.ts): follow delivers commands separately from settings and the clinical journal. The monitor applies only newer commands using the existing local visibility controls. The tab stores the applied revision and scope alongside its local choices, so polls and refresh do not undo a later local change. Another explicit command can override it, including a repeat of the previous instruction.

## 1.3.1.49 — Step 3A: Simulation candidate lifecycle

The [room](worker/sessionV3Room.mjs) serialises membership changes. Each fresh invitation opening creates a random claim. The [browser](src/session-management/simulationRoom.ts) strips the link fragment and keeps only the room and claim in tab session storage after joining. No name, hardware identifier or fingerprint is used. A refresh or wake uses that claim, not a fresh join. A copied tab with the same claim represents the same membership, not a second candidate.

- **Join and retry.** A retry of the active claim refreshes presence without clearing pending work. Previously, a delayed retry from a displaced candidate could take the slot back because the reusable ticket was still valid. The room now rejects displaced claim digests with 410, including after the newer candidate leaves. A fresh opening with a new claim can still take the slot. The room keeps up to 256 displaced digests per invitation. At capacity, a further displacement returns 429 without disturbing the current candidate. Replace the invitation to start a new list; replacement also revokes the previous ticket and claims.
- **Suspension and leave.** A 45-second presence timeout removes the candidate and fences pending work, retaining only the last resumable digest. Before this change only monitor follow could reclaim it. The lobby now explicitly requests resume on heartbeat. Plain heartbeat remains a presence check. Only the matching claim can resume an empty slot. Leaving, including after timeout, revokes resume without consuming the reusable link. Room end or the original two-hour expiry removes all membership state. None of these operations extends room expiry.
- **Monitor recovery.** The [candidate connection](src/session-management/useAnaesthConnection.ts) uses the [same eight-second monitor lease](src/core/sessionV3Lease.mjs) as the room. A delayed poll or response could otherwise skip restoration after a suspended browser woke. A missed lease, restored page or network return pauses the candidate locally, rejects stale responses and clears queued setting proposals. One follow with sequence zero requests the authoritative snapshot and the existing clock and intervention recovery. A short visibility change alone does not pause the monitor. No instructor reattachment or new join is triggered.
- **Shared boundary.** [Session lifecycle](src/core/sessionLifecycle.ts) handles visibility, restored pages, network return, single-flight presence and cleanup. The V3 lobby and existing shared teaching hook use it without changing their membership transports. MV, Anaesth and ITU retain their product adapters. The online V3 Simulation route is still Anaesth only. No new launcher, role, storage schema or clinical behaviour is introduced.

The [V3 regression](scripts/session-v3-join-regression.mjs) uses a local room, controlled time and browser events to cover replay, suspension, recovery, terminal cleanup and replacement. The [shared teaching regression](scripts/teaching-join-regression.mjs) checks that wake does not rejoin or overlap membership writes. These are automated simulations of browser lifecycle events, not physical-device tests.

## 1.3.1.48 — Step 2: shared run and assignment logic

The [runtime contracts](src/core/runtimeModes.ts) define the live modes and roles. The [product session reader](src/teaching/session/productRuntimeMode.ts) reads an explicit Simulation or Teaching mode from live product state. The repository and running session default to Teaching for older rows. Only the panel may use its launch preference as a fallback. MV retains its negotiated transport and clock. The Sessions launcher, Studio and assignment links still have different purposes: selecting a mode does not join a room or authorise an assignment.

The [local recovery policy](src/core/localRunScope.ts) separates the owner of local records from eligibility for a manual transition. Both products use the same decision. It does not authenticate a user or replace the product's checkpoint validator.

| Context | Local owner | Manual ramp |
| --- | --- | --- |
| Plain Standalone | Product and Standalone | Eligible |
| Existing Teaching session | Product, session ID and role | Eligible outside a case |
| Scenario, rehearsal or assignment | Existing local owner, if any | Excluded; the scenario runtime handles its own stage |
| Live Simulation, linked V3 or V2 preview | None for these local records | Excluded |

The first-frame reader, case runtime, restart and reset use the same path key. Keep assignment storage tab-local and the existing assignment suffix. Monitor depth, BIS and visibility retain their additional learner and stage checks. Room generation, payload validation, expiry and reset remain separate. The local owner alone is not a verified learner or attempt ID.

[The shared assignment hook](src/teaching/scenario/useSharedSelfDirectedScenario.ts) now starts, reports and clears both products' self-directed runs. The [MV adapter](src/eduvent/useEduventInstructorScenarioRuntime.tsx) retains direct launch, its preset conversion and its endpoint rule: the last linear stage or a path with no enabled outgoing branch. The monitor retains product redirection and reports completion when the runtime completes. Closing a run removes the assignment parameter; switching to an instructor preset only detaches the run. The existing RPC still allocates a new reporting ID on reload. A recovered stage does not imply a durable assessment or a resumed reporting ID.

Run [session management](scripts/session-management-regression.mjs) for mode, ownership and permission checks and [MV recovery](scripts/mv-transition-recovery-regression.mjs) for assignment reporting, repeated refresh and exit. These checks do not implement a live Classroom, a shared class roster or durable Remote scoring. Keep these separate from the existing Teaching path. No change to physiology, alarm rules, clock authority or layout.

## 1.3.1.46 — Step 8G: recover a transition before the first samples

On main 96c03a42 the Anaesth Standalone test used Step 3, a 10 s transition to HR 140 and a refresh after 5 s. The selected target was 140 and the interpolated rate was 107.44 before and after reload, but the measured display fell from 97 to 78. The first waveform window was generated at the recovered time before the active transition was loaded. The five contributing beats were all 78. The first accepted Simulation snapshot could also leave provisional beats in the initial window (81 displayed for 87.3 modelled in a short catch-up). In MV Standalone, a compliance ramp from 65 to 45 produced 59 immediately before reload, 45 in the initial integration window and 58.8 on the next tick. The saved ramp was valid in both products; the first model input was not.

For a plain Standalone refresh, the existing tab-local checkpoint is inspected before the initial patient and waveform are constructed. The mounted owner still consumes it once. Product, age, origin, target, duration and active interval are checked. Scenario, assignment and session links are excluded. The initial target is combined with the existing depth checkpoint, not a second depth command. A new monitor window uses the model at the recovered time; it does not reconstruct the preceding five beats. The display can therefore move forward relative to the last averaged reading. Existing smoothing continues from the new samples.

The same core preparation accepts the authoritative Simulation ramp at the session's simulation time, with the original product interpolation. A newly mounted monitor discards only provisional history on first acceptance of an active room ramp. An already attached page does not clear history on reconnect. No additional sync messages are sent. In MV the private window is rebased to the checkpoint's progress, including when a long transition began before the new window. The same projection is used for accepted room recovery. Neither the local window nor time spent reloading is counted as extra ramp progress.

The first-sample tests cover both directions, repeated refresh, paused 4× resume, and simulated instructor and candidate snapshots. MV coverage includes the mounted Standalone integrator and the Simulation adapter contract, not live pairing. Classroom rehearsal and Remote assignment retain their stage/learner scope. Live Classroom was unavailable for Step 8F test 12; tests 9–11 passed according to the operator.

Separate finding, outside recovery: after a completed local HR ramp, a second change can start at its new target even without a reload. The render path can overwrite the effective reference before the change effect captures its origin. This is not addressed here. To isolate recovery, establish the initial rate with transition time zero, then choose a duration before setting the new target.

## 1.3.1.45 — Step 8F: patient depth recovery

On main 62a522c3, the mounted Anaesth Patient slider was set to 3 after three 100 ms frames. After another 40 frames, the simulator read 12.3 s, BIS index 80.3265, display 85. Pagehide saved a BIS sample and visibility but neither a drug nor a running ramp. The remount started at 8 s, depth 5, still showing 85. Ten frames later the index and display were both 100.

The numerical checkpoint contains no patient inputs. The local drug checkpoint is conditional on drugs and the ramp checkpoint expires on completion. Otherwise the monitor constructs a fresh awake patient. There is a second overwrite: the first local gas frame compares its zero-concentration depth to a null previous automatic depth and can replace a manually restored selection. The linked startup already protects the instructor snapshot. Neither changing BIS smoothing nor saving its displayed number can correct the missing patient input.

[Depth recovery](src/edumon/depthRecovery.ts) restores the **base** depth, sensitivity, response, pre-depth response baseline and last automatic depth. The last automatic depth is the comparison reference, not the selected depth. If paused before the first gas frame, the reference comes from the existing zero-MAC calculation. The action runtime still computes drug-adjusted depth once. The existing display resynchronises when drug restoration completes. The depth selector does not replay an intervention or restore a whole patient.

- **Standalone:** read a validated tab checkpoint before initialising the patient and elapsed time. The existing pagehide/reset hook alone consumes and clears it. For a selected non-awake depth the saved simulation seconds, pause and speed are the initial clock inputs. The five-minute wall-time window limits eligibility only. The six-vital ramp retains its original start, duration and interpolated values; the depth input travels alongside them.
- **Simulation:** both roles use the existing instructor patient snapshot, including the response baseline. No local depth record, new messages or change to candidate permissions. The V3 launcher currently supports Anaesth, not ITU.
- **Classroom:** use the accepted local product/session/role, learner and stage identity, never an instructor clock override. A rehearsal uses the standalone case path. A live learner's local checkpoint does not set pause, speed or time.
- **Remote:** require a verified assignment and learner as well as the accepted case/stage and matching simulation time. A reissued run ID does not change the learner identity. The generic scenario record is keyed by invitation, so only authored depth is eligible until that scoped record is verified. Do not copy a previous learner's live depth or response baseline.
- **Boundary:** the common Anaesth/ITU monitor handles the same patient field. ITU has no manual depth slider; its tests supply the shared patient input. The [mounted tests](scripts/depth-recovery-regression.mjs) and [linked tests](scripts/bis-recovery-regression.mjs) check the next simulated frame, not just storage. No expansion of volatile-agent, drug, general patient or waveform recovery. MV is unchanged.

## 1.3.1.44 — Step 8E: local monitor visibility

On v1.3.1.43 a fresh tab context retained the BIS value but lost all four enabled displays in both products. The local drug checkpoint intentionally excludes events, while the V3 role store alone subscribed to the monitor switches. The fix shares [the display reader and restorer](src/edumon/monitorVisibility.ts), not the drug or numerical payload. It imports only recognised effect-free event toggles, preserving existing actions without replay or logging. The local EtCO₂ switch and instructor-only copies retain their own presentation source. Visibility never changes access rights.

- **Simulation:** the [existing role store](src/session-management/candidateMonitor.ts) retains the original enabled list and room/generation checks, with optional local display IDs. It never publishes visibility. The V3 launcher remains Anaesth-only.
- **Standalone, Classroom and Remote:** the [monitor](src/edumon/EdumonApp.tsx) uses the accepted local recovery identity with a separate `loppjusim.local-monitor:` checkpoint. The existing pagehide hook consumes it once within five minutes. Product, owner, session and role, learner, case/stage and verified assignment separate runs where applicable. A new stage or launch does not restore an unrelated selection. Explicit stage exclusions take precedence. No cross-device preference is introduced.
- **Reset:** the existing reset clears the checkpoint and runtime toggles. The next pagehide captures only the switches that are still live, including any local presentation settings retained by the existing reset. No reset code changed.

[Local regression](scripts/monitor-visibility-regression.mjs) covers both products, combinations, expiry, malformed data, reset, local rehearsal and assignment isolation. [Linked and BIS tests](scripts/bis-recovery-regression.mjs) verify different selections per role and the first visible restored value. The local rehearsal is not a live multi-learner trial.

## 1.3.1.42 — Step 8D: one BIS numerical owner

[The mounted reproduction and recovery contract](BIS_RECOVERY.md) supersede the earlier BIS notes below. The temperature instance previously owned both portals, leaving the linked gas instance unable to save or display its recovered reading. The workspace now mounts the same model for Anaesth and ITU. It reads the restored run before creating the numerical surface and advances on committed simulation deltas, with the original action-time depth lookup.

The existing instructor checkpoint carries an optional **bisSample** alongside **bisIndex**. Its time, index, display, phase and jitter travel with existing clinical writes only. A later valid sample supersedes an older one; a tie preserves the local display. Reset removes both fields. The local role store is scoped by room and generation. Standalone and learner-local runs use the existing pagehide checkpoint, isolated by product, owner, accepted stage, learner and verified assignment where applicable. These are recovery inputs, not new teaching permissions. No BIS history or new traffic is shared. The V3 launcher remains Anaesth-only.

## 1.3.1.41 — Step 8C: drug recovery

**Cause.** The V3 instructor already checkpoints active actions. Standalone had no corresponding snapshot, and local scenario checkpoints retained the patient and stage but not active drugs. A new monitor therefore started with an empty action runtime. The first independent capnography frame could also set the action time back to zero after import, even while paused.

**Local recovery.** [The shared checkpoint hook](src/core/useLocalCheckpoint.ts) writes to tab session storage on pagehide, consumes the entry once and expires it after five minutes. This is refresh recovery, not crash recovery. Elapsed wall time never advances a dose. A drug checkpoint is independent of whether a patient ramp is active. The monitor restores its simulation time, speed and pause state and seeds capnography at that time. The existing engines determine the effect at each simulated instant.

[The drug snapshot](src/edusim/actions/localDrugCheckpoint.ts) uses the existing runtime representation and includes original effect IDs, start and stop times, intensities, active infusions, the instance counter and bounded drug history. It validates the saved data before import. Import does not call the administration path, emit room commands or replay Session Logger entries. Non-drug actions and monitor switches are not restored from the drug snapshot. Reset clears the active runtime, runtime history and local checkpoint.

**Authority.** Linked V3 Simulation and V2 do not use the Standalone record. The V3 instructor checkpoint and accepted command suffix remain authoritative. Local runs are scoped to product and owner, with scenario, stage and assignment where applicable. A scenario must first pass its existing recovery checks. Current Classroom rehearsal and Remote assignment paths are local; no new live Classroom transport is introduced. ITU uses the shared monitor and its own action library. MV has no corresponding drug runtime. BIS numerical history remains separate (Step 8D).

See [the automated refresh regression](scripts/anaesth-drug-recovery-regression.mjs) and the [synchronisation matrix](SESSION_SYNCHRONISATION_MATRIX.md#4-drugs-and-events).

## 1.3.1.38 — Step 8B: physiological transition recovery

**Cause.** The V3 patient snapshot contained the target and the selected duration. On initial apply the candidate seeded its previous target with that same patient and cleared its local transition. The clock recovered correctly but no origin remained to interpolate. The same loss occurred when an instructor reattached. A second issue in the scenario lifecycle cancelled the checkpoint writer when a restored stage replaced its adapter.

**Contract.** `src/core/transitionRecovery.mjs` stores an optional `{ from, start, duration }` alongside the existing target. Times are simulation seconds, not wall time. The owner defines the origin and validates the input shape. The existing clock determines progress; pause holds it and speed changes only the rate at which time advances. A completed transition resolves to its target. A replacement edit starts at the effective value, not the prior target. No sampled readings, action history, engine internals or waveform data travel with the transition.

**Anaesth V3.** Only the authenticated instructor publishes `ramp`. It includes HR, rhythm, SYS, DIA, SpO₂ ceiling and perfusion. The existing interpolation handles rhythm at the midpoint. Temperature, gas and ventilator controls are not added to this manual ramp. Changes to device settings do not restart it. The room validates the optional record, fences it at reset, and returns it on attach/follow with the normal patient sequence. Reconnection uses the instructor clock and the same original start. Older snapshots without an origin restore the target; missing history cannot be reconstructed. A new monitor may briefly show a different five-beat pulse average despite matching patient inputs.

**MV.** `src/eduvent/transitionRecovery.ts` converts integrator time to scenario-relative seconds. The existing Simulation snapshot carries an optional transition; the durable copy is metadata in the existing patient JSON, stripped before model use. Only shared patient settings in Simulation carry this metadata. Use the existing clock generation, ignoring mismatched generations. Where the cloud row has no `session_clock`, only the saved checkpoint time is available. The integrator keeps its private sample window, and the original interpolation and sex midpoint rule remain unchanged. No new transport, database column or migration is needed.

**Local and authored recovery.** Manual transitions outside a scenario use a one-use, tab-local pagehide record scoped to product and, in live Teaching, session and role. The five-minute wall-time limit only controls record expiry. The existing scenario recovery stores the stage origin, current target or settings, and stage clock. Each adapter reconstructs the original authored mask and per-variable durations, including an active manual edit inside a case. Assignments use a separate tab and assignment key; launch waits for recovery before starting a new case. The periodic checkpoint and pagehide use the existing activity/expiry policy. A refresh is not a request to execute stage actions again. A crash without pagehide may only recover the last periodic scenario checkpoint; an unsaved local manual change cannot be reconstructed.

**Scope.** Classroom rehearsal is a local launch. Live Teaching keeps the instructor lesson clock distinct from learner-local progress. Remote runs remain independent. Current ICU monitor code shares the Edumon adapter; a future ITU engine can supply its own origin, validator and time mapping. No new ITU or Classroom runtime is introduced. V2 preview, pharmacology, BIS, numerical averaging and waveform history retain their existing owners.

## 1.3.1.37 — Anaesth V3 gateway

The public Worker forwards `clock` only on `publish` and `clockRevision` only on `follow`, including when the same requests carry interventions, NIBP, TOF and alarm limits. The room still validates the clock, instructor writer and candidate claim. The first 8 seconds on the monitor are the initial trace window, not a connection acknowledgement. The regression exercises both the gateway and the room; direct room tests alone cannot verify the gateway allowlist.

## 1.3.1.34 — Instructor time and recovery

`src/core/sessionClock.mjs` defines the common clock policy. Time is simulation milliseconds, not a browser wall-clock timestamp. A reference holds elapsed time, speed, paused state, generation and revision. Each device advances locally using monotonic time. The instructor supplies a new reference at initial connection, recovery, pause/resume, speed changes or a new generation, and at most once per 30 seconds for routine drift checks while running. This does not change the existing transport polling cadence.

**Anaesth V3 Simulation.** The authenticated instructor's existing publish can include a clock without incrementing the patient settings sequence. A follower sends its last clock revision, or zero to request a fresh reference on join/recovery. The room projects the last running reference using its own elapsed time; the browser adds half the measured request duration, capped at 500 ms. A paused reference never accrues time. A reattached instructor recovers from the last accepted clock or later intervention checkpoint, without counting the outage. While that page restores, the room withholds the old running clock. Stale writers, duplicate revisions and inconsistent speed, pause or generation are fenced. A disconnected follower holds until a fresh reference and the existing clinical recovery are available.

**MV and live Teaching.** Existing MV snapshots carry the reference without a new ticker. The shared Teaching row optionally stores `session_clock` for Anaesth and MV. Apply `supabase/migrations/20261229_session_clock.sql` before relying on cloud recovery. Its update guard checks instructor ownership and rejects stale revisions. Without the column the existing session transport remains available, but this durable clock recovery is unavailable. The 500 ms clock-only display broadcast is no longer used on these two products; pointer traffic is unchanged.

**Boundaries.** For Simulation, a live model behind the instructor catches up in bounded local steps; a model ahead waits, rather than running backwards. A new instructor page can only recover recorded time, not unrecorded progress. The clock does not replay missed physiology, actions or waveform frames. Live Teaching shares lesson time and pause/speed, not a learner's stage time, patient or actions. This prepares Classroom; the Classroom rehearsal launcher is still local. Standalone and Remote do not acquire a session clock. Future products can supply their own local time and step budget to the same policy.

## 1.3.1.33 — Anaesth Patient targets across modes

Where Patient controls are available, the six sliders read and edit the selected patient state. The monitor continues to use the effective patient state. HR can therefore respond to a drug without moving its slider. Temperature retains its selected value even when an intermediate transition sample omits it. This does not change the timing of temperature updates.

Standalone, Classroom rehearsal and Remote assignments use local targets. Linked Simulation uses the existing instructor snapshot and recovery path. The candidate still has Actions only. This change introduces no new session messages.

## 1.3.1.32 — Anaesth Patient slider targets

The instructor's HR, SYS, DIA, SpO₂ ceiling and peripheral perfusion controls read the selected patient state. Each edit updates that state rather than copying the interpolated patient. The pressure coupling option remains local: only the resulting pair is published. The existing snapshot restores the selected targets on reattachment. Each monitor still calculates its own readings, and refreshing does not transfer ramp progress.

## 1.3.1.31 — Anaesth instructor Session Log

The instructor panel follows the active local log scope even if it mounted before the room was configured. It reloads the room's stored entries and replaces the old subscription when that scope changes. The accepted intervention supplies the author, ID and simulation time. The viewer distinguishes separate interventions at the same time by ID. The alarm history cursor remains independent.

For linked settings, the first instructor snapshot is a baseline. Only acknowledged changes are logged, and a candidate request is attributed to the candidate only when the published value matches. Standalone keeps its existing debounced settings log. Teaching and the Session Log remain unavailable to the candidate. No additional room messages or changes to the simulator are required.

## 1.3.1.30 — Anaesth alarm limit logging

The existing slider still updates limits live. Only a completed gesture or arrow-key adjustment produces an `alarm.limit.changed` event. The Session Log uses the catalogue to resolve the parameter, bound, unit and precision. The originating monitor supplies its elapsed simulation time at completion. The generic Anaesth settings differ excludes limit fields in standalone and V3 so hydration and remote updates cannot generate a second row.

In V3 Simulation, use matching clients and worker in a new room. The optional `completed` metadata and `after` cursor travel in the existing alarm-limit exchange. Only an authenticated instructor publish may commit an entry. The room identifies the writer from the accepted pair, not a client-supplied role. It can recognise a drag whose last value was already accepted before release. An instructor conflict rejects the whole candidate pair. Neither completing an adjustment nor reading the log increments the limit revision.

The room retains the latest 2,000 accepted adjustments until it ends or expires. Each monitor imports them into its existing Session Log, scoped locally to the room and role, using a tab-stored cursor and a non-credential log ID that changes when the instructor starts a new session. Clearing the local view retains the cursor. No teaching database write, shared alarm lifecycle, sound, silence or acknowledgement is introduced.

## 1.3.1.29 — Anaesth temperature limits

The existing exchange carries eight pairs (sixteen fields). Use matching clients and worker in a new room. Local profiles from earlier releases retain valid limits and gain the temperature defaults. The catalogue supplies a 0.1 °C step. Validation checks integer ticks and rejects off-grid values without rounding them into an accepted snapshot. The local temperature switch gates the Temp tab and both warnings, not the stored pair. The tab never takes focus automatically. The rule reads the effective patient's temperature, ignoring absent values and the display's 37 °C fallback. No new alarm timing or shared state is introduced.

## 1.3.1.28 — Anaesth respiratory limits

The existing exchange carries seven pairs (fourteen fields). Start a new room with matching clients and worker. Older local profiles retain valid pairs and gain missing defaults. The local capnography switch gates both Resp settings and both monitor alarms, without removing limits from storage or the room. The controller reads the latest modelled rate and EtCO₂, not the ventilator setting or a separate waveform sample. A measured zero rate is valid; absent ventilation suppresses EtCO₂. The existing alarm clock, escalation, silence and pairwise instructor precedence are unchanged.

## 1.3.1.25 — Anaesth alarm limits

The existing publish/follow exchange now carries five pairs: HR, SYS, DIA, MAP and SpO₂. The worker validates the complete ten-field snapshot. Both roles can edit. Only the instructor commits; the limit revision is independent of settings and interventions. If an instructor publish arrives first, the candidate rebases only uncontested pairs against the confirmed snapshot. An instructor edit to either end wins the entire pair. Lost requests retry the same snapshot; more recent slider changes wait for the reply. The worker rejects stale writes. Use matching clients and worker in a **new room**; saved local six-field profiles can migrate, but partial wire snapshots are not accepted.

SYS and DIA use one configurable pair each for ART and NIBP. ART evaluates measured values only while displayed. NIBP uses the last completed cuff, not pressure during inflation. Each tab retains only the six pressure thresholds used on first evaluation, identified by role, room, reset generation, cycle and measurement time. Refresh can reuse those thresholds without replaying a measurement or restoring an alarm lifecycle. If tab storage is unavailable or this is the first observation on a new device, the first local evaluation uses the current limits. Alarm activation, resolution, acknowledgement, sound, silence, timers, highlighting and dialog state never enter the room.

### Adding a configurable alarm pair

1. In `src/edumon/alarmLimitPairs.json`, use a stable prefix and unique ID. Supply label, unit, bounds, step, defaults, applicable `platforms` (`anaesth`, `icu`, `mv`), ordered `tabs` and `anyOf` monitor IDs. Include Main for quick access when appropriate. Keep `legacy` only for the existing Teaching/V2 subset. The shared dialog groups the applicable definitions, drops empty tabs and renders one group at a time. Display filtering never removes a pair from persistence or the wire.
2. Add the separate evaluation rule in `src/edumon/alarmDefinitions.ts` with its measured source, visibility, priority and distinct alarm key. Register its label in `alarmMetricHighlights.ts` if needed. Do not model a condition-only alarm as a numeric pair.
3. Extend the profile, visibility, threshold and two-role regression checks. A new platform can supply its own definitions and monitor IDs to the shared dialog; do not enable new rules in ITU or MV by adding a tab alone. The shared controller owns timing, sound and silencing.

## 1.3.1.24 — Shared pause, local waveform freeze

In online Anaesth Simulation, the instructor publishes pause and resume through the existing settings snapshot. The candidate's pause control is read-only, including its long press. On loss of the instructor or a failed follow poll, the candidate still pauses locally. The first valid snapshot on reconnection determines whether it stays paused or resumes. This does not synchronise elapsed clocks.

Freeze holds the local ECG, ART and pleth samples, capnogram with its scale, and BIS trend. The clock and rolling histories advance unless the simulation is paused. Numerical readings, drug effects and alarms use live state. Releasing Freeze displays the latest local history without changing pause. No freeze setting or samples enter the room. A refresh starts with live traces. Standalone, Teaching and V2 keep their existing paths.

## 1.3.1.23 — Instructor display recovery

In online Anaesth Simulation, both roles now save Inv BP, BIS, Temp and EtCO₂ visibility independently in tab session storage. The existing monitor helper matches the role, room and verified reset generation. It restores only empty display toggles from the pinned catalogue and the local capnography switch. No activation, log entry or session command is replayed. A different room or generation starts without these saved selections. The cache does not distinguish a new simulation that reuses the same room and generation. BIS numerical recovery is unchanged.

## 1.3.1.22 — Alarm limits only

Linked Anaesth monitors exchange the six HR, MAP and SpO₂ thresholds through the existing authenticated publish/follow polls. The room validates the same integer ranges and ordering as the dialog. A candidate may propose changes against the last confirmed limit revision. Only the instructor's publish commits them. If both edit one pair, the instructor wins; edits to separate pairs can coexist. Retries and stale revisions cannot replace newer limits. Reattachment restores the room's limits before publishing local preferences.

To add a pair, add one entry to `src/edumon/alarmLimitPairs.json`. Its key is the stable prefix for the Low and High fields. The catalogue supplies the dialog, defaults, saved-profile recovery, validation and pairwise merging. Older local profiles get defaults for missing fields. Add the corresponding local evaluation in `src/edumon/alarmDefinitions.ts` separately. The wire format requires every configured pair, so deploy a changed catalogue to both monitors and the worker together and start a new room.

The limit revision is independent of patient settings, interventions and device observations. Alarm evaluation, acknowledgement, silence, timers, sounds and dialog state stay local. Standalone, Teaching and the V2 preview retain their existing paths.

## 1.3.1.21 — Candidate TOF observations

The V3 monitor polls opt into a separate TOF observation on authenticated follow/publish. Only the candidate can send an activation and its count/ratio. The instructor receives the observation, not a command, and never sends its own reading. An opaque scope changes on each new simulation or reset. A numbered press accepts one result; duplicate requests cannot restart its cue or replace the result. A fresh activation highlights the instructor tile amber for two seconds on receipt. There is no replay on attachment.

Each role stores its last completed reading in tab session storage, with the last applied candidate revision so an instructor's later private measurement survives refresh. Standalone uses a separate local entry cleared on reset. An unfinished stimulation is not resumed. The shared measurement model and the V2 preview are unchanged.

## 1.3.1.20 — NIBP schedule

The room advances the cycle clock at the last accepted instructor speed until the next exchange, using zero while paused. Both monitors use the returned clock and rate for the countdown. Standalone uses local simulation elapsed time. The eight-second cuff still runs on wall time. STAT and a hold on the tile request a single measurement without changing the interval or the existing deadline. A scheduled reading due during a manual one waits for the cuff to finish. Off still cancels the next cycle.

## 1.3.1.19 — NIBP and speed ownership

The authenticated publish/follow exchange carries an optional NIBP request and room state, separate from the patient snapshot, ventilator proposal and intervention queue. Either role can select STAT, a 2/3/5-minute cycle or Off. The room accepts commands against its cuff revision; a retry cannot repeat a cycle. Only the instructor supplies a sample using the existing measurement function. The room shares the start and peak, then releases the same completed reading to both monitors after eight seconds. Changing a setting during a cycle does not restart the cuff. Off cancels the next cycle, not the current reading. STAT selects one reading and disables automatic repeats.

The interval uses wall time from completion, not simulation speed. A single due time drives the countdown and the next request. Reattachment restores the last result, active cuff and due time, without restarting a cycle. A new simulation reset generation clears them. No separate timer runs on the candidate. A due cycle waits for an instructor sample and does not backfill missed measurements. NIBP alarms still use completed measurements. Only the instructor can change speed in linked Simulation; this does not change pause, reset or other controls.

## 1.3.1.18 — Linked BIS recovery

The instructor can include a single optional unjittered BIS index (0–100) in the existing clinical checkpoint. The worker validates the value and removes it on reset. It is an initial measurement seed on verified recovery, not a live feed, a new command, or a display setting. No additional checkpoint is sent for BIS alone. Local tab samples are scoped to role, room and reset generation; without a usable local sample the verified index or the existing depth target seeds a new trend. No history is transferred. A linked monitor waits for the restored patient and actions before running BIS.

## 1.3.1.17 — Anaesth Simulation: linked transitions and candidate BIS

The existing snapshot carries the target and transition duration. Each monitor starts from its previous value, or its current interpolated value on retargeting. The ramp uses local simulation time, so pause and speed still apply. The initial snapshot establishes a baseline, not a transition from the default patient. Neither elapsed ramp progress nor waveform history is transferred.

A candidate starts a new BIS trend with the same-tab reading for the verified room and reset generation. Without a saved sample it uses the existing BIS target for the effective depth. On recovery a provisional awake frame cannot replace a saved non-awake index before the first normal sample. A confirmed awake state and deliberate reset still return to 100.

## 1.3.1.16 — Anaesth Simulation: targeted Step 4b and refresh fixes

The instructor HR control reads the patient target while the monitor continues to interpolate. The V3 capnogram uses the respiratory model's effective resistance at each step. The volume-mode pressure display adds the difference between the existing obstructed and unobstructed pressure projections, without changing the controls or delivered ventilation. Pressure-controlled modes retain their set pressure; VG-PC respects its limit.

The candidate stores only its local monitor selections and last BIS index and displayed value in tab session storage. The initial recovery waits for the validated intervention generation and matches the room and generation. No monitor activation is replayed, no claim or history is stored, and the instructor's monitor is unaffected. A new room or reset starts fresh. This is not a shared monitor policy or a full physiology checkpoint.

## 1.3.1.15 — Anaesth Simulation FiSevo only

The footer and instructor Physio control use the same `patient.anaestheticGases.fiSevoPercent` setpoint. The candidate footer proposes `{ setting: 'fiSevo', value }` via the existing settings exchange. The room validates 0–8% in 0.1% increments in every ventilation mode. The instructor retains priority. The latest pending request is only a slider preview, not a model input. Refresh restores the confirmed setpoint, not EtSevo or MAC history. A FiSevo-only edit does not restart a patient transition.

## Proposed 1.3.1.14 — Anaesth Simulation, Step 3 (not tested or deployed)

The linked monitor adds a version-2 **intervention exchange inside V3**, not the separate Session Engine V2. The original probe path remains version 1. The [connection](src/session-management/useAnaesthConnection.ts) starts settings independently of the library load. Only the online Anaesth monitor attaches the [clinical adapter](src/session-management/anaesthActions.ts). Neither browser runs a second clinical model.

- **Compatibility.** Both clients load the existing Anaesth/all definitions or the built-in fallback. The instructor pins a deterministic digest of the complete definitions, access metadata, level scales and source. Both clients must agree. Use canonical indices for recovery, not for rendering order. Missing, mismatched or unsupported clinical state must not fall through to local administration. Reopen both monitors with a matching library; a changed catalogue may need a new room.
- **Access.** The room derives the role. Only the instructor approves the queue head. Candidate access requires a definition marked allowed or a room-specific event grant. An instructor uses the existing long press on a restricted event to grant/revoke it; the separate level button still selects severity. A grant applies to the single candidate slot, including replacement, until revoked or the room ends. No Teaching session grant is imported. Visibility alone is not permission. Monitor display switches remain local.
- **Commands.** One UUID per gesture, preserved on retry. Proposals contain no effect definitions. An accepted pulse, start, stop, running level, inactive selection, grant or target override is ordered separately from settings. Only an explicit start can open a toggle. Stop and running intensity include the start ID and revision. Selecting a level by itself does not administer a dose. The instructor supplies simulation time; live applications retain the accepted ID in the runtime log. Two presses at one timestamp remain distinct.
- **Recovery.** An instructor checkpoint stores the applied position, simulation-time anchor, effect serials, catalogue indices, intensity, start/stop times, active toggles (including zero-effect toggles), selections and grants. An accepted decision persists with its preceding checkpoint. Later publishes advance that checkpoint. A fresh page installs it without reactivating historical doses or logging them again, then catches up on the committed suffix without triggering historical events. Ordinary live delivery uses the existing runtime methods. Keep the current generation, applied position and acknowledgement distinct.
- **Reset and limits.** The instructor's reset must be acknowledged before the local reset proceeds. The new generation clears actions and pending commands, not the room grant policy. A candidate cannot reset the shared simulation. The room keeps the previous receipt limits, adds a clinical journal byte budget and bounds the instructor checkpoint to 48,000 bytes. A full queue or incompatible state is an error, not permission to replay or discard a dose. The existing settings and ventilator path do not need a clinical checkpoint.
- **Scope.** The recovery clock is an anchor, not continuous clock synchronisation. Waveform history, gas kinetics, manual transitions and other physiological state are not restored by this feature. This does not claim exact convergence of the two local models. The existing role layout, waveform, alarms, offline and other session modes are unchanged. The earlier sections below describe their respective historical releases.

## Release 1.3.1.13 — Anaesth Simulation, Step 2: transport only

The [connection](src/session-management/useAnaesthConnection.ts) can carry an optional version-1 intervention exchange in its existing publish/follow cycle. The [channel](src/session-management/interventionChannel.ts) requires an explicit adapter. The live monitor supplies none. Only the regression harness opts in, using a numeric probe (integer 0–255). No drug, event, engine reset or waveform data is transmitted. Settings-only clients continue to omit the exchange.

1. A handshake returns a non-secret room ID, instructor epoch, reset generation and participant device ID. The [room](worker/sessionV3Room.mjs) derives the actor from the verified writer or active claim, not a supplied role. The [exchange](worker/sessionV3Interventions.mjs) validates the version, scope and fields. Each gesture has a new UUID, retained on retry.
2. Both roles can propose. Only the instructor can accept or decline the first pending proposal and supply the simulation timestamp. The room checks the settings revision at submission and decision. The durable room write precedes a successful reply. The ordered command sequence is independent of settings and does not coalesce repeated gestures.
3. Each participant reports its last applied sequence. The room returns up to 16 accepted entries per exchange. The channel buffers gaps and applies a contiguous sequence once, including on the originating device. A fresh channel starts at zero and replays the current generation into a fresh adapter. This is not a clinical checkpoint.
4. Candidate replacement or loss invalidates that candidate's pending work. Instructor reattachment or lease loss fences the old epoch and all pending proposals. Accepted records survive either change. An instructor-only test reset advances the generation and clears delivery cursors; previous records are not replayed. A retry of the same reset cannot advance the generation twice.
5. The room retains up to 32 pending proposals and 512 total records and reset IDs until room expiry or end. Full queues reject new work rather than evicting retry receipts. No new polling loop, connection or preview deployment is required.

Before any clinical integration, define how the runtime restores active effects, time and history without repeating a dose. Probe replay alone cannot provide this guarantee. See the [regression fixtures](scripts/session-v3-intervention-regression.mjs) and [matrix](SESSION_SYNCHRONISATION_MATRIX.md).

## Release 1.3.1.12 — Direct Anaesth Simulation invitations

Open the Simulation link or scan the QR code to go directly to the candidate monitor. No name or confirmation is required. The same link can be opened repeatedly until the original two-hour expiry. The last successful join occupies the single candidate slot and disconnects the previous claim. Replacing the invitation or ending the session revokes the link and all associated claims.

After joining, only the claim remains in tab session storage. A monitor refresh can resume the same claim even after the 45-second presence timeout, provided no other device has joined and the candidate has not left. A timeout still removes presence and pending changes. Leaving clears the claim, not the invitation. The instructor cannot recover a previously consumed link issued before this release; replace that invitation once if needed.

This applies only to online Anaesth Simulation. The candidate panel, instructor authority and other session modes are unchanged.

## Release 1.3.1.11 — Anaesth Simulation candidate controls

The connected V3 candidate sees only **Actions** (Drugs and Events) in the Controls panel. Patient, Physio, Teaching and the patient profile shortcuts are hidden. The original ventilator bar, monitor hardware and Lobby link are unchanged. Instructors and Standalone users retain all four tabs and profiles. This is a presentation rule, not a change to the session protocol or action permissions.

## Release 1.3.1.10 — Original Anaesth workspace with V3 connections (historical)

Use the [Simulation lobby](https://ventilator-simulation.stephen-sciberras.workers.dev/?sessionMode=simulation) to open the two monitors. The GUI follows v1.3.1.00 (d7a63fc) with a connection status and Lobby link. The original workspace is shared across Standalone and both V3 roles. Do not filter its tabs or impose additional control locks for a V3 connection.

- Verify Actions (Drugs and Events), Patient, Physio and Teaching. On a narrow screen use Display and Controls; on desktop check the side panel. Check Freeze, Laser and alarm controls against Standalone.
- Use the single ventilator bar under the monitor. Change mode and drag a setting as in Standalone. Candidate input updates the local controls immediately. The connection coalesces rapid edits and relays validated settings to the instructor, who remains the only publisher. A conflicting instructor update takes priority.
- Drugs, events, laser and alarms are local, not synchronised over V3. Restoring the Teaching tab does not turn the Simulation room into a Teaching session.

## Release 1.3.1.09 — Anaesth candidate controls (historical)

Open both simulators as below. On a phone, switch between **Display** and **Controls**. On a PC, the controls are beside the monitor. The full ventilator strip scrolls horizontally when needed. Both views share one pending edit. Manual mode has FiO₂ and PEEP only; the mode selector stays available.

1. Select **VC-AC** on the candidate. Confirm the mode on both devices, then request VT 550 mL and RR 16/min separately. Check that the I:E ratio is retained.
2. Select **PSV**. Check that PS and ETS replace the mandatory settings. Change PS on the instructor and verify the candidate follows.
3. Disconnect the instructor. Controls remain visible but disabled. Patient, Physio, Teaching, alarm limits and clock controls remain restricted. Drugs, events and laser are not linked.

The Worker and instructor validate mode, range and step against the current snapshot. The instructor uses the same ventilator control conversions as its own edits. Only the instructor publishes snapshots. No new runtime or engine state is transmitted.

## Release 1.3.1.08 — Two-way Anaesth settings (historical)

Use [Simulation](https://ventilator-simulation.stephen-sciberras.workers.dev/?sessionMode=simulation) → Anaesth. Start a session and invite one candidate, then select **Open connected simulator** on both devices. Keep the two original tabs.

1. With the instructor connected, set a patient transition to Immediate and change heart rate or pause. Check that the candidate follows the instructor.
2. On the candidate monitor, select **FiO₂** and move the slider to 45%. Wait for confirmation, then set **PEEP** to 8 cmH₂O. Check each value on the instructor and candidate monitors.
3. If the instructor changes the settings before a pending request is applied, the newer instructor settings prevail. The candidate can retry after receiving the new settings. Disconnect the instructor and check the candidate pauses and cannot send a new request.

Only integer FiO₂ (21–100%) and PEEP (0–20 cmH₂O) are enabled for candidates. An edit is sent after the slider settles. The room holds one proposal per revision, not a candidate snapshot. The instructor checks its local settings before applying the proposal and publishing the next revision. Reattachment invalidates previous proposals. A lost acknowledgement does not require the candidate to repeat an intervention.

The local engines are unchanged. This does not synchronise elapsed time, waveform history, drugs, events, laser or alarm state. Other ventilator controls remain instructor-only. This release does not add display invitations or change Teaching, Classroom or Remote.

## Release 1.3.1.07 — Production public key loading

Cloudflare Workers Builds on main fetches the configured project's public signing keys during the build. The Worker can then check a matching token without a live Auth subrequest. The key source is fixed, only public P-256 verification fields are retained and no credentials are sent. Local builds and non-main builds skip prefetch. A failed download does not stop Standalone deployment. The runtime lookup remains available on a cache miss.

**Key rotation:** rebuild after changing or revoking signing keys. A bundled key remains trusted until the Worker is redeployed, subject to token expiry. V3-AUTH-LOAD indicates a verification service failure with no bundled keys. V3-AUTH-KEY indicates one with keys present. These are not candidate connection failures.

## Release 1.3.1.06 — Instructor verification

For V3 host requests the Worker uses Supabase Auth's getClaims with the configured project's public signing keys. It accepts only a verified ES256 token from that issuer with authenticated audience and role, a permanent email account and a valid subject and expiry. The browser cannot supply a key or a room owner. The public key request sends no user credentials. Unknown keys fail closed. V3-AUTH now refers to verification service errors such as a failed public key fetch; a rejected token returns 401.

Unlike a fresh account lookup, local verification does not check revocation on each call. A previously issued token may remain valid until its expiry. Review this policy before changing the project's signing algorithm. The session room and writer lifetimes are unchanged.

## Release 1.3.1.05 — Simulation startup diagnostics

In **Home → Simulation → Anaesth**, sign in and choose **Start session**. A new room shows a QR code and candidate link. On returning to an existing room the original invitation is not reissued; replace it only if the previous link is no longer needed.

The Worker checks the signed-in user against the configured project before accessing the room. One upstream 5xx can be retried within the original eight-second deadline. The room write is not retried. Failure messages identify the stage:

- **V3-AUTH**: upstream verification failed. Check the Worker verification log and the Auth service, not candidate pairing. A rejected sign-in still returns 401.
- **V3-ROOM**: the room operation failed. Check the Worker and Durable Object logs for the operation.
- **V3-CONFIG**: check the deployed `SESSION_V3_ROOMS` binding and existing migration.

Use only the error code and operation for support. Do not share credentials, invitation links or request headers. The Monitor connection test below remains unchanged.

## Release 1.3.1.04 — Connect the Anaesth monitors (historical)

Use the [Simulation lobby](https://ventilator-simulation.stephen-sciberras.workers.dev/?sessionMode=simulation), not the separate Teaching controls inside a simulator.

1. Sign in, select Anaesth and start a session. Share the QR or candidate link **before** leaving the lobby. The candidate opens it, enters a name and selects **Join session**.
2. Select **Open connected simulator** on both devices, in their original tabs. The instructor sees the connected candidate's name only after the candidate opens the monitor. The candidate sees **Instructor connected**. The first page may show a waiting status until the other opens.
3. Set the patient transition to Immediate, change HR from 78 to 95 and wait for the candidate's readings to settle. Pause, resume and change speed. Verify the candidate cannot change the instructor's settings. Test a rapid double submission and a second device using the same invitation.
4. Refresh each simulator in the same tab. Disconnect the instructor for at least 10 seconds. The candidate should pause, then recover the latest settings when the instructor returns. A candidate missing 45 seconds of check-ins must receive a new invitation.
5. Use **Lobby** to return to the session controls. End or replace the invitation and verify the previous candidate can no longer follow the room. A new instructor monitor supersedes the old one.

The verified instructor's attach request grants a writer credential held in memory. The room stores its digest and the latest accepted snapshot. A new attachment invalidates the preceding writer. The instructor sends ordered settings or a presence check; the candidate requests changes since its last sequence. Repeated submissions of the same sequence and payload are idempotent. The instructor's eight-second presence lease is separate from the candidate's 45-second membership lease. Room expiry and end delete the snapshot. No session credentials appear in monitor URLs.

This is a connection test, not full engine synchronisation. Waveforms and elapsed time remain local. The candidate receives manual patient settings, transition duration, pause and speed. No drug or event commands, alarm changes, laser positions or waveform history are relayed. Investigate drugs and events separately in both directions in Teaching. Candidate interventions and displays remain future work.

## Release 1.3.1.02 — Online Anaesth room (historical)

V3 describes session management. The existing simulators, teaching sessions and Session Engine v2 retain their current interfaces. This release adds online room membership, not patient synchronisation. One signed-in instructor can host one Anaesth room with one active candidate. The two devices see connection status, not each other's simulator.

### Original lobby test

1. On the instructor device, open [Simulation](https://ventilator-simulation.stephen-sciberras.workers.dev/?sessionMode=simulation), sign in, select Anaesth, then **Start session**. Keep the page open. Share the QR code or **Copy candidate link**.
2. On a second device, open the link, enter a display name and select **Join session**. No instructor account is needed. The candidate should see **Connected as** and the instructor should see the name within a polling interval.
3. Try the same link on a third device. Only the original candidate should be connected. Refresh the joined tab to check that it resumes. A new tab needs a new invite.
4. On the instructor device, select **Replace invitation** and confirm. Check that the old candidate loses access and the old link no longer works. Use the replacement link to join again, then test **Leave session** and **End session**. A new invitation is required after leaving.
5. Check that Standalone and the existing Teaching, V2, Classroom and Remote paths still open independently. Do not expect waveforms or controls to change across screens in this increment.

### Room lifecycle and deployment

- The Worker routes same-origin JSON POSTs under `/api/session-v3/`. It verifies host actions against the configured project's public signing keys (see 1.3.1.06). Local project overrides are not trusted as instructor identity. Anonymous users cannot host. No instructor password or service key is needed.
- The separate SQLite Durable Object `SessionV3Room` serializes membership updates. The migration `session-v3-join-1` adds a new namespace, without altering the V2 or local pairing namespaces. No branch previews or new secret settings are required.
- The single-use candidate invitation is carried in the URL fragment. The tab removes it from the address bar and keeps its claim in session storage. Only digests of the invitation and claim are stored by the room. The instructor's read-only status credential is never included in the invitation. Reloading the instructor page resumes the room without redisplaying the original link. Use **Replace invitation** if needed.
- The room expires after two hours. Both devices poll at roughly five-second intervals. A candidate who misses 45 seconds of check-ins must receive a fresh invitation. A sleeping phone can therefore lose its place. Closing the instructor tab does not end the room. Ending the room immediately invalidates all access and clears the stored name. No patient state, clinical events or scores are transported.

## Entry and compatibility

The home page uses `sessionMode` to select a workspace. Missing or unknown values open Standalone. The selection never supplies a role or credentials. Existing simulator, assignment, invitation and Studio URLs keep their meanings.

| Workspace | Existing runtime ID | Available in this release |
| --- | --- | --- |
| Standalone | `standalone` | Open MV or Anaesth directly. No room is created. Instructor sign-in unlocks existing scenario tools. |
| Simulation | `simulation` | Anaesth supports online joining, instructor settings and candidate mode and ventilator setting requests. Display planning stays local. MV uses its existing controls. |
| Classroom | `teaching` | An instructor can select an eligible saved case and rehearse it in Standalone if the case supports it. Live distribution and roster updates are pending. |
| Remote | `self-directed` | Enter a published assignment code, run the existing local scenario and see the MCQ score. An instructor can publish through Studio. |

The ICU landing card retains its existing availability. The Studio version is independent. A display plan is page-local and disposable. Changing product or leaving the page clears it, but not the online room. The existing session controls remain available inside each simulator.

## Integration audit

- `src/core/runtimeModes.ts` defines the persisted runtime identifiers and cardinality. `src/session-management/modes.ts` maps the new labels onto those identifiers. This preserves existing scenario metadata and links.
- `src/teaching/account/InstructorAccountService.ts` distinguishes permanent instructor accounts from anonymous learners. The new launcher uses the existing account hook and dialog. The scenario repository verifies the instructor and filters by owner and product. Client-side choices alone cannot authorise room creation.
- `src/teaching/scenario/ScenarioRepository.ts` and the MV codec read the saved cases. The existing product routes handle rehearsal with `scenario` and `mode=standalone`. Remote uses `src/selfDirectedAssignments.ts` to resolve the product and open the assignment. Existing run updates record stage and completion. Publication makes a copy of the scenario.
- `SharedScenarioRuntimePanel` handles MCQ submission and existing scenario triggers. The new score counts the first submitted answer for each stage with a valid MCQ key. Polls, unanswered stages and questions without a valid key are excluded. A final-stage MCQ is available even when MV has reached its endpoint. The score is local to the current run. It is lost on reload and is not submitted to an instructor. This is formative feedback. There is no assessment timer. Existing scenario triggers and assignment availability dates remain in force.
- `src/session-v2/engine.mjs` exposes `start`, `submit`, `snapshot`, `fork`, `exportCheckpoint` and `fromCheckpoint`. The current Anaesth v2 preview uses a Cloudflare Durable Object. Its recovery path fences earlier epochs. The existing product teaching sessions and LAN transports are separate. A future adapter must distinguish restoring an authority from applying a replica snapshot. V3 uses separate HTTP requests for membership and the manual settings relay, without modifying an engine.
- The existing offline service worker caches the home route and simulator shell. The new mode selector stays on the home route. The offline cache policy and existing Worker bindings are unchanged. Only the new V3 room binding and migration are added.

## Participant boundaries

The local policy functions do not authenticate a network peer. The room independently enforces instructor and candidate membership. The following engine and display rules describe the target behaviour, not the current lobby.

- Simulation has one instructor and one active candidate. The instructor owns the authoritative local patient. Candidate interventions go to the instructor for validation and sequencing. Additional displays can select their own product-specific view. They cannot send interventions. A view change is local and must never mutate a patient or another display.
- Classroom has one instructor and multiple independent candidate runs. The roster projection retains only participant ID, name and current stage index. A null stage denotes a participant who has joined but has yet to start. Branches may revisit earlier stages. No patient state, screen, action history, answer or score belongs in this feed.
- Remote needs no live instructor. Future instructor reporting must validate answers against the published case on the server. A browser-generated score is insufficient for formal assessment.

## Next integration steps

1. Verify the Anaesth connection on two physical devices. Add separate read-only display invitations when display devices are connected.
2. Connect local engines through a coordinator that relays accepted commands and the latest checkpoint. Verify compatible model and catalogue versions, order updates by epoch and sequence, and deduplicate requests. Keep waveform rendering local.
3. On loss of the instructor, pause replicas and disable interventions. Reconcile from a verified checkpoint on return. Never promote a candidate automatically.
4. Bind the read-only display choices to actual devices. Connect classroom stage events to the instructor roster without transporting clinical data. Add persistent remote submissions separately.
5. Test across phones, tablets and desktops before retiring any existing connection path. Keep offline expansion deferred.

## Verification

Run `node scripts/session-v3-join-regression.mjs` for local Worker, Durable Object and browser helper tests with locally signed test tokens and simulated public key responses. Run `node scripts/session-management-regression.mjs` for policy and scoring checks. Run `npm run build` for the full regression suite, type checking, production bundle and offline manifest. Check the home page version and direct simulator routes after deployment. Test live routes separately from the local preparation pages.
