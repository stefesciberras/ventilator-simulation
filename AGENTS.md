# loppjuSIM project instructions

- Preserve the existing GUI structure, layout, interactions, control availability and simulation engines. Only change the specific feature or control requested. Do not introduce new locks, hide controls or replace panels without explicit approval.
- For Anaesth session connection work, the UI baseline is v1.3.1.00 (commit d7a63fc). Keep the original single ventilator bar, mobile Display/Controls navigation, desktop workspace, Actions (Drugs and Events), Patient, Physio and Teaching. Use existing controls and connect their inputs at the session boundary. Do not change physiology, drug effects, ventilation calculations or alarms.
- Check changes against the baseline and run the relevant regression tests and production build. Preserve offline work, keep Cloudflare branch previews off, and record releases in LOPPJUSIM_CHANGELOG.md.
