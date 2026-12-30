# Step 8D · BIS numerical recovery

## Confirmed on main b6f3e5f5 (v1.3.1.41), before production changes

[Issue #514](https://github.com/stefesciberras/ventilator-simulation/issues/514) gave a conditional reproduction, not evidence that a real refresh supplied an awake frame. The following controlled reproduction uses the mounted React monitor, fresh JS contexts with the same tab storage, the V3 client and worker intervention exchange, and a deterministic frame clock. The account/catalogue service and room transport are test doubles. Read the numeric panel, not the fixed waveform scale. Instrumentation observed mount, ownership, seed, first frame, action time and index without changing the model.

| Case | Before reload | At restored mount, before another frame | After advancing |
| --- | --- | --- | --- |
| Standalone, Propofol, 4× | 52 s, depth 2, index 40.768, display 44 | Drug time 52 s, depth 2, index 100, display 100 | 55.2 s, index 78.571, display 82 |
| V3 instructor, depth 3, 4× | Tab sample 45.25 / 48, instructor checkpoint 44.25 at 40 s | 40 s, depth 3, linked seed 45.25 / 48, **owner 100 / 100** | 41.2 s, 93.035 / 99; 61.2 s, 53.533 / 57 |
| V3 candidate, identical inputs | Same independent tab sample and instructor seed | Same two mounts and values | Same progression |

With no injected readings, the linked monitor also produced a suppressed number but saved **no** BIS tab sample or instructor index. A second run injected the above valid samples to distinguish missing persistence from ignored persistence. On both roles the very first frame already saw depth 3 and started from 100. No intervening awake frame was necessary. The display fell gradually because the normal 8 s smoothing was operating on the wrong initial index.

### Why the earlier changes missed it

- The original lagged trend (9e537cf2, 48305a50) gained another mount inside the temperature surface (8e0254f8). The singleton portal fix (661d19e0, PR #334) prevented a duplicate display but chose the first mounted instance, not the instance with the right recovery inputs. Reset/remount changes (fb17c60a, 53bb584d, debf1df6) cleared history but did not change ownership. V2 (7aa213f7) added its separate authoritative projection.
- In the actual workspace, the temperature surface precedes the Ana gas controls. Its BIS receives only the patient. The linked gas child remounts on the verified role/generation, after the room snapshot and clinical import, but cannot take ownership. Only the owner runs the model and writes samples. The winning instance has no local monitor or instructor publisher. It initializes both numbers to 100 and starts a fresh sampling phase. In Standalone and ITU, there is also no local BIS checkpoint at all.
- PR #510 (9b0c62da) added candidate tab storage. #511 (602d9c87) added a linked seed and provisional awake guard. #513 (ded03161) extended recovery to both roles, added the instructor checkpoint and protected initial gas depth. These changes applied to the non-owning instance. Isolated storage/seed tests could therefore pass. #514 correctly left physical verification open. The later display, freeze, transition and drug work did not fix the numerical owner. Step 8C restores active effects, not the BIS index, last sample or sampling phase.
- A mounted regression must inspect the owner, its unrounded state, first trend point and actual numeric portal. An extra delay, a changed awake rule or a different smoothing coefficient cannot correct this failure.

## v1.3.1.42 · Recovery lifecycle

1. [The workspace](src/edumon/EdumonWorkspacePanel.tsx) mounts one [BIS surface](src/edumon/EdumonBisTrend.tsx), not a competing instance per temperature and gas panel. The existing portal hosts, visibility switches and freeze rules stay in place. V2 still projects its authoritative measurement; it does not start the local model.
2. [The monitor](src/edumon/EdumonApp.tsx) supplies the committed simulation time and run identity. Local recovery checks the matching stage after scenario restoration. Linked recovery uses the verified room, intervention generation and attached monitor, after the clinical checkpoint and accepted commands have been applied. Readiness is an existing lifecycle condition, not a timer. A transient disconnect does not discard an already verified surface.
3. [The shared contract](src/edumon/bisRecovery.ts) validates the unrounded index, displayed integer, sample phase, last jitter and simulated timestamp. The newest valid sample wins; a tie retains the local display. Legacy index-only checkpoints remain readable. A saved index of 100 is legitimate during induction or awakening. The first render seeds both refs and the numerical panel, and starts a fresh local trend at the restored value. No history is transferred.
4. The restored clock is a new origin. Only positive simulated deltas advance the index and sample phase. The existing depth calculation reads the current action time, including active effects. Passing the display timestamp into that lookup would also move the action runtime clock by a rounding error: the reversal regression caught this. The target curve, 8 s smoothing, 0.75 s sampling, ±7 jitter and genuine awake rule are unchanged.
5. The local hook saves once on pagehide, with the existing five-minute, single-use tab policy. Both linked roles use the same local monitor store and save their current sample on pagehide. Only the instructor contributes the optional sample to the existing clinical checkpoint. The worker rejects invalid fields and retains the latest accepted sample if an otherwise valid checkpoint is older or omits it. The sample and legacy index are excluded from publication deduplication: no new interval, message or authority. Intentional reset clears the local reading, phase, jitter and trend as well as both checkpoint fields.

## Scope and evidence

| Mode | Source | Tested boundary |
| --- | --- | --- |
| Standalone | Product-local tab checkpoint | Mounted Anaesth and ITU, active sedation, induction, suppression, repeated reload, pause, 4× resume, reset. Anaesth emergence and genuine awakening. |
| Simulation | Instructor clinical checkpoint, with the role's own latest same-room, same-generation sample | Mounted Anaesth instructor and candidate with real V3 client and worker exchange, delayed catalogue, reconnect, stale samples, new room and reset. ITU uses the same contract; the current V3 launcher only accepts Anaesth. |
| Classroom | Independent session, role, learner, case and stage; local physiological time, existing lesson clock rules | Local rehearsal and scope contract, not an end-to-end live class. |
| Remote | Accepted case/stage, verified assignment and learner, local tab | Assignment reload and learner isolation. A launch can allocate a new run ID, so the stable assignment ID, not the invitation or transient run ID, identifies recovery. |
| MV | Not applicable | No BIS surface or recovery changes. |

The [mounted tests](scripts/bis-recovery-regression.mjs) inspect live refs, React state, first point and DOM mutations, not merely the stored JSON. ITU uses an injected test catalogue, not a new clinical definition. The suite does not require a live account, deployment or manual simulator access.

### Separate dependency in Step 8D

Manual depth without active sedation is a different case. In the Standalone probe, depth 3 produced an index of 84.364 and display 91. Reload restored 84.364 / 91, but the patient itself reloaded at depth 5 and the clock at 8 s instead of 11.1 s. The next sample correctly returned 100 for that input. This is not the ownership failure above, where the patient stayed sedated. [Step 8F](SESSION_ARCHITECTURE_V3.md#13145--step-8f-patient-depth-recovery) addresses this at the patient input rather than in BIS. BIS must not invent a sedated patient or suppress real awakening. No claim is made about recovery of other uncheckpointed inputs.

### Manual acceptance after an approved release

1. In Anaesth and ITU Standalone, enable BIS and use a supported sedating action. Refresh during the fall, at a stable low value and during emergence. If the local switch is off, re-enable it immediately. Compare the first number and the next sample, not the fixed 100 scale. Check that the action is not repeated.
2. Repeat twice at 4×. Pause at a low value, refresh, wait, then resume. The number should hold while paused and continue from the same point. Allow a genuine return to 100 when fully awake.
3. In an Anaesth V3 room, enable BIS separately on both devices. Pause and refresh the instructor, then the candidate. Resume, disconnect one device briefly and reconnect it. Each role should retain its visibility and resume from its own or a newer instructor sample.
4. Reset, then open a different room or case. Verify that no old reading returns. Where available, repeat with two Classroom learners and a Remote assignment in the same tab, then a different learner. MV should be unchanged.
5. Record the role, product, mode, speed, depth, active drugs and the number before reload, at first paint and after the next sample. Report a manual-depth-only failure separately.
