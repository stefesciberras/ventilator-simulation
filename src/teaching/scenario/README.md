# EDUSIM scenario core

Shared scenario runtime, product registry, and product-aware saved-scenario persistence for EDUVENT and EDUMON.

## Step 4B — execution contract (not yet connected to the apps)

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

**Next:** 4C connects Standalone to the product runtime, existing logger and live recovery.
The integration must coordinate checkpoint and effect acknowledgement, including failures between
the two, before claiming exactly-once delivery. 4D adds the authoritative V3 boundary. Classroom
and Remote policy tests do not imply live availability. Run
`node scripts/scenario-execution-contract-regression.mjs` for the focused contract fixtures.
