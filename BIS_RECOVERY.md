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
