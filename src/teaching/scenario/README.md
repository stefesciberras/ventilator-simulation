# LoppjuSIM scenario core

Shared scenario runtime, product registry, and product-aware saved-scenario persistence for EDUVENT and EDUMON.

## Simulation pause and new actions

Pause stops new learner inputs, not just the scenario timer. A learner sees a
paused notice; the question and its answer controls are unavailable until
Resume. A self-directed learner must still be able to resume their own clock.
In a linked V3 room, a rejected clinical command keeps its rejection receipt.
Retrying the same ID cannot turn it into a dose on Resume. Login, reconnection
and delivery of already accepted records are not new clinical actions.

Standalone and instructor action buttons, new NIBP/TOF requests and manual
scenario controls use a monitor-local queue. The notice shows the last action
and pending count. Resume runs one queued action per render, in selection order,
so the scenario observer can see each activation. A manual stage command is
valid only for the stage and visit where it was selected. A reset, new run or
session end clears pending actions. Reopening the browser does **not** retry
unsent actions: a tab marker warns the instructor to check the log before
selecting them again. Accepted activity still uses the normal recovery path.

This policy does not alter drug kinetics, in-progress transitions, the separate
waveform freeze, or the instructor's patient and ventilator configuration
sliders. The V3 room checks apply to Anaesth, not an implementation of new
Classroom or Remote session transports.

## Step 4E.2C — Anaesth V3 Simulation media

In Scenario Studio, choose an instructor-owned **Media** library file tagged
**Anaesthesia** or **All**. Set a path to **Media acknowledged** for an image
or video, or **Video finished** for a video. A path requiring both waits for
both responses on that visit. Direct links and embedded media still work in
Standalone; for V3, replace them with a library item. The simulator does not
fetch arbitrary external links on behalf of a candidate.

- On entry the instructor has a preview. The candidate receives the active
  viewer only, not the scenario controls. **Hide media** stops playback;
  **Show media** in Session details reopens it. An unavailable item shows
  **Retry**. Check the instructor account, product tag, file and browser codec.
- The instructor resolves just the active file by ID and verifies ownership,
  product, kind, MIME and size. The existing room writer publishes a temporary
  signed reference to the private case-media bucket. The reference stays in
  Worker memory (four minutes, with a five-minute signature); the live
  instructor refreshes it if it expires or the room instance is evicted.
  It is not stored in the durable room, scenario checkpoint or Session Log.
- The candidate requests bytes through a separate no-store POST. The room
  verifies the live claim, room, controller, display scope, generation, run and
  visit before the gateway fetches only the configured private bucket. The
  response contains no library ID, storage path, signed URL or teacher notes.
  The viewer downloads the complete file (up to 25 MB) before playback. The
  gateway requires an allowed content type and valid content length. It
  does not proxy redirects. This is access control, not copy protection:
  bytes already received cannot be recalled remotely.
- The candidate may acknowledge after loading, or finish a playing video.
  The room accepts one pending response for the active visit, never while
  paused. Only the instructor commits the path and clinical stage. An accepted
  response without a transition is logged as a response, not a new stage.
  A browser completion event is not proof of attention or viewing duration.
- Refresh restores only the candidate's playhead for that room and visit.
  Playback requires Play after pause or recovery. A reset, new visit, room end
  or replaced claim invalidates the previous grant. The browser releases its
  local object URL when the viewer closes for good. A temporary outage does
  not replay a response or a clinical action.

Run [the paired room and gateway regression](../../../scripts/session-v3-media-regression.mjs).
This is Anaesth V3 only. MV and ITU retain Standalone media; this does not
enable additional modes, change database permissions or require a migration.

## Step 4E.2B — Standalone scenario media

In MV, Anaesth and ITU, entering a media stage opens a separate viewer. Drag
its header on wide screens. **Hide media** pauses a clip without changing
stage; **Reopen media** in the stage controls shows the same viewer. If the
controls are hidden, open them from the scenario indicator first.

- A library binding is resolved by ID through the existing access checks.
  **Retry** repeats the lookup and requests a fresh signed URL. A missing,
  inaccessible or undecodable file cannot satisfy a media path. Direct
  references without a library ID continue to load directly.
- **Acknowledge media** becomes available after the image loads or the browser
  has decoded a video frame. **Video finished** requires actual playback and
  the browser's end event. Neither a URL nor seeking to a saved position
  completes the stage. Each event is accepted at most once per visit.
- Pause stops playback. Use Play after Resume to continue. Standalone
  acknowledgements selected during pause use the existing queue and notice;
  refreshing cancels queued inputs. Paused learners cannot acknowledge.
- The existing Standalone checkpoint saves the last playhead for that run
  and visit. Refresh restores a valid position without autoplay, reissuing
  clinical actions or repeating an accepted media event. Revisiting a stage
  starts a fresh visit. Signed URLs are not part of playback recovery.
- Linked instructors can preview without submitting a learner response.
  See 4E.2C above for V3 candidate delivery.

Run the [viewer](../../../scripts/scenario-media-regression.mjs),
[EDUMON](../../../scripts/standalone-scenario-regression.mjs) and
[MV](../../../scripts/mv-transition-recovery-regression.mjs) regressions.

## Step 4E.2A — Studio 0.13.3 media stages

1. Sign in as an instructor, select MV, Anaesth or ITU and set **Stage type**
   to **Media**. **Choose from library** shows your items tagged for the
   selected product or All. Select a thumbnail to bind it to this stage.
   **Upload** adds a file to the same library for this product and selects it.
   The existing 25 MB limit and JPEG, PNG, WebP, GIF, MP4, WebM and QuickTime
   rules apply. Browser codec support still determines what can play.
2. Use **Preview** to check the file. The title is local to the stage.
   **Replace from library** changes the binding; **Remove from stage** clears
   it without deleting the original. If the file is missing, belongs to a
   different account or is no longer tagged for this product, Studio shows
   an unavailable notice. Replace it rather than editing a storage path.
3. Set the outgoing path to **Media acknowledged** for an image or video, or
   **Video finished** for a video. Manual and other compatible paths remain
   available. Replacing a video with an image does not rewrite a path. Fix the
   warning before saving, exporting or publishing. An incomplete stage remains
   a local draft. Disabled paths do not prevent saving.
4. Saved stages and schema v1 exports carry the library ID, original storage
   path, title, kind and MIME type. Preview URLs are temporary and stay in the
   viewer. Importing a reference does not copy a file or grant access. Existing
   compatible direct HTTP(S) and embedded image/video data references can still
   be imported and previewed. Treat external URLs as untrusted until reviewed.

This is authoring only. It does not change scenario playback, pause, recovery,
access policies or candidate delivery. Private media still requires separate
V3 delivery work. Run [the Studio regression](../../../scripts/studio-media-regression.mjs)
with Node to check all three adapters and the editor against a local storage stub.

## Scenario Studio 0.13.2 — action paths and questions

- New drug, event and parameter paths default to **Either**. When the actor is
  omitted, Anaesth and ITU use the same default during conversion. Explicit
  Candidate or Instructor paths retain that restriction. Either does not grant
  permission to act: the runner still observes only accepted actions.
- In Standalone, the local drug menu records an instructor action. With Either,
  use the drug menu once. A trigger hold is an explicit intervention, not a way
  to acknowledge the previous dose. A Candidate-only path will not match a
  local instructor action.
- An unanswered question opens in its own dialog when its stage is entered.
  Hiding it does not submit an answer or pause the clock. Reopen it from the
  stage controls in Standalone. In V3 Simulation only the candidate answers;
  the instructor sees progress and the accepted result. The candidate has no
  stage control panel. Session offers **Show question** only while a question
  is unanswered; **Show scenario** is reserved for the instructor. Restoring
  an answered visit does not prompt again. First-answer and branching rules
  still apply.
- Studio exports `.loppjusim.json` with `format: "loppjusim-scenario"`,
  `schemaVersion: 1` and the product-specific authoring document. Drug/event
  triggers now use `clinical-action` and retain catalogue IDs such as
  `propofol`. Previous file formats and unwrapped JSON are not supported.
  Old stored test cases using the former trigger type may need to be recreated.
  No stored records are deleted or migrated. Storage keys and the database
  schema are unchanged. This does not enable new teaching modes.

## Step 4D — Anaesth V3 Simulation

Connect the candidate monitor, sign in as the instructor and select an owned case
supporting Simulation in the scenario library. Use the existing stage panel for
manual paths, trigger holds, stage overrides and ending the run. The Session
panel can reopen a hidden scenario for the instructor. Only the instructor runs the case. The
candidate can answer the current question but cannot navigate, force a clinical
action, publish a display command or supply an actor. A jump does not administer
a drug or score a question.

- **Authority:** the shared runner uses the same Studio conversion, execution
  contract, branch priority, clinical catalogue checks and scoring as Standalone.
  The instructor tab pins the authored definition and revision, account, room,
  candidate display scope, reset generation and action catalogue. The room gates
  projection updates by current writer, run, visit and increasing revision.
  A candidate receives only the current stage name, progress and optional question
  text and options. Notes, future stages, answer keys and explanations stay private.
  The first valid answer for the current visit wins. The instructor scores the
  first answer for each question; polls do not count.
- **Accepted observations:** the room selects accepted pulse/start records after
  the stage's clinical head and records changed settings on accepted snapshots.
  The original actor is retained. A proposal, declined action, local preview,
  grant, dose selection, stop, override or hydration is not an activation.
  The runner matches these facts with native measurement/time predicates. An
  explicit instructor force goes through the clinical queue and awaits acceptance;
  an observed action never sends another command.
- **Stage effects:** Anaesth Simulation resolves the same stage default, per-variable
  overrides and derived effects as Standalone. Immediate changes apply at entry;
  linear changes use independent durations in simulation seconds. The instructor's
  V3 patient snapshot carries the target and an optional `scenarioRamp` with the
  original start and validated numeric paths, origins and durations. Both monitors
  interpolate locally, without sending intermediate values or replaying stage actions.
  Refresh and reconnect use the existing room clock. A later stage replaces the plan,
  reset clears it, and changing a target cancels only that track. Manual vital ramps
  retain their separate presets. Only explicitly applied monitoring controls
  use the existing candidate display revision on stage entry. A retry or restore
  does not reapply the display mask. Neither local visibility nor alarms are
  written back to the instructor.
- **Recovery:** the private run record lives in instructor tab session storage, not
  the Standalone key. V3 alone restores the clinical checkpoint, clock, patient
  and displays. The sequencer restores its visit, timing, facts and answers without
  entering the stage again. A pending entry without a committed checkpoint stops
  recovery for review. The case is not transferable to a new instructor tab that
  lacks the private record. Reset, candidate replacement and room closure invalidate
  the old run. This is not a distributed transaction across the room, browser and
  logger. The Session Log deduplicates entries and completions by command ID.
- **Scope:** this integrates only linked Anaesth V3. It does not distribute
  instructor media files (added separately in 4E.2C), enable MV or ITU Simulation, or implement Classroom
  or Remote. Future adapters should supply their own verified scope, observations,
  presentation and recovery policy rather than copying the sequencer.

Automated coverage: [paired V3 room and monitor regression](../../../scripts/session-v3-scenario-regression.mjs).

## Step 4C — supervised Standalone

MV, Anaesth and ITU use the same local command boundary in [standalone.ts](standalone.ts)
and [runtimeCore.ts](runtimeCore.ts). Start a saved scenario as its signed-in instructor
in Standalone. The product adapter supplies the Studio document, supported controls and
native trigger predicates. The runner resolves all observations in a frame together.
A manual path is a choice. Holding a clinical trigger requests the authored action once;
holding a non-clinical condition is an override, not a dose or an answer. The existing
time-trigger pause and simulation pause remain separate. No new simulator controls.

- **Recovery:** the existing v2 record retains the pinned definition, revision, run identity,
  ordered command IDs, current visit, first answers and product checkpoint. The tab marker
  and signed-in instructor must match. A restart is a new run. Existing age limits apply.
  Old records retain the compatibility path. The current case is not replaced by an edited
  library copy on reload.
- **Interruption:** write a pending marker before applying an entry. Save the resulting stage
  and product state before removing it. If the receipt is already committed, restore it;
  otherwise stop and ask the instructor to check the patient and Session Log. Never replay
  a possibly applied intervention. This is local recovery, not a cross-tab lock or a
  transaction spanning the browser and the logger.
- **Product state:** MV retains the existing transition/clock path. EDUMON imports drug
  instances and separately validates active events against the product catalogue. Display
  masks apply on entry only; the instructor's subsequent display choices survive refresh.
  Historical actions are not reissued. A missing or invalid event definition rejects recovery.
- **Journal:** record a single stage entry or completion per command ID in the existing Session
  Log. Clinical actions retain their normal action records. The panel derives the MCQ score
  from accepted first answers, not the number of visits. Polls do not count.
- **Scope:** this does not change linked Simulation, Classroom or Remote execution. Their
  existing paths are retained. The next step is 4D, authoritative V3 execution in Anaesth.

Run `node scripts/standalone-scenario-regression.mjs`, `node scripts/mv-transition-recovery-regression.mjs`
and `node scripts/scenario-execution-contract-regression.mjs` for focused checks.
Use `npm run verify` and `npm run test:geometry` for the full build gate.

## Step 4B — execution contract

The existing React runner and the new contract both call [the same resolver](resolveTransition.ts).
Branches precede linear stage triggers. Lower numeric priority wins, with ties in document order.
Only enabled outgoing paths are considered. No changes to the product engines or existing session flow.

### Prepare a run

1. Select the product adapter using the verified preset or assignment, not a URL parameter.
   For a stored case, use `executionDocument(adapter, name, stored)`. For Studio input, validate
   the document **before** converting to a product type. The editor's regular `toDocument` remains
   unchanged. Execution omits editor-generated Continue links, retains legacy linear triggers and
   respects MV schema 9 paths. EDUMON's missing legacy branch source means all stages.
2. Build `scenarioCapabilities(adapter, actions, learnerChoices)` with the product's authorised
   action catalogue and the explicitly approved manual path IDs for this case revision. Do not
   infer learner choices from the presence of a manual trigger. Default to an empty list.
   `prepareScenario` checks the mode, product, stage IDs, paths and trigger vocabulary. It does
   not validate clinical values or replace product-specific checks.
3. Create one `createScenarioExecution(scope, document, capabilities, saved?)` per logical run.
   Pin product, mode, definition ID and revision, session or assignment, run ID, reset generation
   and verified participant IDs. Use a local session ID for Standalone. Never use an invite,
   reporting ID or preferred launch mode as proof of identity. A replacement or reset needs a
   fresh scope. An old checkpoint with a different key is rejected.

| Runtime | Starts and evaluates | Instructor control | Learner input |
| --- | --- | --- | --- |
| Standalone | Verified local instructor | Choose, override or explicitly force an authored action | Local responses on the same device |
| Simulation | Instructor, one shared writer | Choose, override or explicitly force | Accepted observations, media and answers; no direct stage command |
| Teaching (Classroom) | Each learner, independent run | Target one learner's run | Accepted observations, media, answers and approved choices |
| Self-directed (Remote) | Assigned learner only | None | Accepted observations, media, answers and approved choices |

Display-only and unknown identities are never writers. A Classroom group operation, if introduced,
must issue independent targeted commands. No patient state or answers belong in a roster.

### Commit and recover

Call `commit(verifiedActorId, command, automatic?, accepted?)` on the single owner. Only the trusted product
boundary supplies accepted observations and a pure time/condition matcher. Do not accept a caller's
role, a raw clinical request or an unverified checkpoint. The command carries the run key, a stable
event ID, the next sequence (starting at 1) and the current visit (0 before launch).
The same stage can have different visits. A rejected, duplicate, stale or out-of-order command
returns null and produces no entry. Accepted observations can satisfy a trigger but never request
another dose. An override jumps without dosing or scoring. Only a separate, authorised `force`
can request an executable action from an enabled path. Use the returned receipt as the journal
input. An entry is emitted only on a stage change, including a deliberate revisit.

Persist the checkpoint, not the returned effect. The checkpoint retains visit, consumed IDs,
observations for the current visit and the first valid option per stage. Polls and invalid keys
are unscored and cannot satisfy a correct-answer trigger. A final question requires a response.
Restoring the checkpoint emits no entry or clinical action. This is a new schema, not a migration
of existing live recovery data. IDs are retained for the run; storage limits remain an integration
decision. The contract handles one in-memory writer, not concurrent ownership or durable delivery.

The integration must coordinate checkpoint and effect acknowledgement before claiming
exactly-once delivery. Classroom and Remote policy tests do not imply live availability.
