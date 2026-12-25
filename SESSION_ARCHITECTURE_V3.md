# loppjuSIM session management V3

## Release 1.3.1.00

V3 describes session management. The existing simulators and Session Engine v2 retain their current interfaces. This release adds a common entry point, instructor preparation, a participant policy and local assessment scoring. The replacement online coordinator is a later increment.

## Entry and compatibility

The home page uses `sessionMode` to select a workspace. Missing or unknown values open Standalone. The selection never supplies a role or credentials. Existing simulator, assignment, invitation and Studio URLs keep their meanings.

| Workspace | Existing runtime ID | Available in this release |
| --- | --- | --- |
| Standalone | `standalone` | Open MV or Anaesth directly. No room is created. Instructor sign-in unlocks existing scenario tools. |
| Simulation | `simulation` | An instructor can prepare a local display plan for one shared patient. Devices do not connect through this page yet. |
| Classroom | `teaching` | An instructor can select an eligible saved case and rehearse it in Standalone if the case supports it. Live distribution and roster updates are pending. |
| Remote | `self-directed` | Enter a published assignment code, run the existing local scenario and see the MCQ score. An instructor can publish through Studio. |

The ICU landing card retains its existing availability. The Studio version is independent. A preparation is page-local and disposable. Changing product or leaving the page clears it. The existing session controls remain available inside each simulator.

## Integration audit

- `src/core/runtimeModes.ts` defines the persisted runtime identifiers and cardinality. `src/session-management/modes.ts` maps the new labels onto those identifiers. This preserves existing scenario metadata and links.
- `src/teaching/account/InstructorAccountService.ts` distinguishes permanent instructor accounts from anonymous learners. The new launcher uses the existing account hook and dialog. The scenario repository verifies the instructor and filters by owner and product. Client-side choices alone cannot authorise future room creation.
- `src/teaching/scenario/ScenarioRepository.ts` and the MV codec read the saved cases. The existing product routes handle rehearsal with `scenario` and `mode=standalone`. Remote uses `src/selfDirectedAssignments.ts` to resolve the product and open the assignment. Existing run updates record stage and completion. Publication makes a copy of the scenario.
- `SharedScenarioRuntimePanel` handles MCQ submission and existing scenario triggers. The new score counts the first submitted answer for each stage with a valid MCQ key. Polls, unanswered stages and questions without a valid key are excluded. A final-stage MCQ is available even when MV has reached its endpoint. The score is local to the current run. It is lost on reload and is not submitted to an instructor. This is formative feedback. There is no assessment timer. Existing scenario triggers and assignment availability dates remain in force.
- `src/session-v2/engine.mjs` exposes `start`, `submit`, `snapshot`, `fork`, `exportCheckpoint` and `fromCheckpoint`. The current Anaesth v2 preview uses a Cloudflare Durable Object. Its recovery path fences earlier epochs. The existing product teaching sessions and LAN transports are separate. A future adapter must distinguish restoring an authority from applying a replica snapshot. No new transport is enabled.
- The existing offline service worker caches the home route and simulator shell. The new mode selector stays on the home route. The offline cache policy, Worker bindings and deployment configuration are unchanged.

## Participant boundaries

The new policy functions operate on local data. They do not authenticate a network peer. A coordinator must enforce these rules independently before accepting a message.

- Simulation has one instructor and one active candidate. The instructor owns the authoritative local patient. Candidate interventions go to the instructor for validation and sequencing. Additional displays can select their own product-specific view. They cannot send interventions. A view change is local and must never mutate a patient or another display.
- Classroom has one instructor and multiple independent candidate runs. The roster projection retains only participant ID, name and current stage index. A null stage denotes a participant who has joined but has yet to start. Branches may revisit earlier stages. No patient state, screen, action history, answer or score belongs in this feed.
- Remote needs no live instructor. Future instructor reporting must validate answers against the published case on the server. A browser-generated score is insufficient for formal assessment.

## Next integration steps

1. Verify instructor identity on the server. Issue separate candidate and display invitations. Enforce role limits and revoke replaced connections.
2. Connect local engines through a coordinator that relays accepted commands and the latest checkpoint. Verify compatible model and catalogue versions, order updates by epoch and sequence, and deduplicate requests. Keep waveform rendering local.
3. On loss of the instructor, pause replicas and disable interventions. Reconcile from a verified checkpoint on return. Never promote a candidate automatically.
4. Bind the read-only display choices to actual devices. Connect classroom stage events to the instructor roster without transporting clinical data. Add persistent remote submissions separately.
5. Test across phones, tablets and desktops before retiring any existing connection path. Keep offline expansion deferred.

## Verification

Run `node scripts/session-management-regression.mjs` for policy and scoring checks. Run `npm run build` for the full regression suite, type checking, production bundle and offline manifest. Check the home page version and direct simulator routes after deployment. Test live routes separately from the local preparation pages.
