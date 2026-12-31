# EDUSIM scenario core

Shared scenario runtime, product registry, and product-aware saved-scenario persistence for EDUVENT and EDUMON.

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

Call `commit(verifiedActorId, command, automatic?)` on the single owner. Only the trusted product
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
