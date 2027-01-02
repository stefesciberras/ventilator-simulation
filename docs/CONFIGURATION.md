# loppjuSIM Configuration — Settings v0.5.0.3

**Alarms** and **Display** are independent configuration modules. The [module version registry](../src/moduleVersions.ts) tracks Settings independently of the [overall application release](../src/appVersion.ts), payload schema (1) and user revisions. Other module versions are deferred.

## Using the page

Open **Dashboard → Configuration** (`/settings`) and sign in with an instructor account. The left sidebar stays visible on wider screens. At 820 px and below, open **Sections** to choose a section. Selecting one closes the list; Escape closes it without changing sections.

- **Alarms** opens first. **History** switches between alarm and display revisions for the same scope. **General**, **Network**, **Teaching** and **Simulation** are placeholders, not configuration modules. They have no controls, defaults or storage.
- Each editor loads on first visit. Switching sections then keeps the selected simulator and unsaved edits in memory without saving, publishing or reloading. Changing scope or reloading still prompts before discarding unsaved changes.

Select the organisation or **Personal settings** in either editor or History. The page uses the active organisation if it is still available, otherwise the first available organisation or personal scope. Personal settings are private, not a copy of the organisation document. The editor loads the selected scope's draft, its latest publication, or factory defaults, in that order. Members without organisation write access see published values or defaults, never the organisation draft.

- Choose **Anaesth**, **MV** or **ICU**. One document covers all three. The ICU subset shares the corresponding Anaesth limits and banner priorities; the page marks these fields. MV is independent. A larger integer (1–10) means higher banner priority. Severity and activation recency remain the existing tie-breakers. Fixed and inactive entries are not editable.
- **Save draft** stores the complete validated document. One draft per module and scope is shared by the organisation's authorised editors, or private to the individual instructor. **Discard draft** removes only that draft. Unsaved edits are not saved automatically.
- **Publish** confirms and consumes the saved draft. **History** shows the stored revisions, dates and rollback sources. **View** opens a read-only snapshot in Alarms. **Back to editor** restores the working values. **Roll back** requires no pending edits or draft, confirms the chosen earlier revision and publishes a new revision with its values.
- **Restore factory defaults** replaces all three sets in the current editor only. It never writes directly, deletes history or changes a simulator panel. Save and publish to persist the reset. A concurrent change requires a reload before editing again.
- **Reset to defaults** in an alarm panel restores that simulator's pinned limits only. It does not publish, affect another session, clear local silencing or replace priorities. A running session never follows a later publication or rollback.

## Display startup profiles

Choose **Display** and a product. Edit instructor and candidate columns independently. A single Display document contains the six profiles. Use **Save draft**, then **Publish** in the organisation scope. **History → Display history** can inspect or roll back a publication without changing Alarms. **Restore factory defaults** edits all six profiles in memory; save and publish to make the change effective.

| Product | Supported choices | Factory startup |
| --- | --- | --- |
| Anaesth, ICU | Invasive BP, BIS, temperature and EtCO₂/capnography | Optional displays off; existing core rows unchanged |
| MV | Volume, CO₂ or oesophageal pressure in slot 3; a different signal or Off in slot 4 | Volume, then Off; pressure and flow remain fixed |

[Display schema](../src/configuration/displayPin.mjs) validates complete documents and product pins. The server independently checks the exact keys, types, signals and slot combinations on save, publish and rollback. The migration extends the existing private RPC without adding grants, rewriting existing revisions or changing the Alarms schema. Apply it separately before enabling Display in production. Until then, the Display editor reports that its migration is needed. A missing, invalid or unavailable publication leaves the existing product behaviour intact, including legacy MV preferences and product-specific resets. It never suppresses a valid alarm publication.

[Organisation lookup](../src/configuration/organisationConfiguration.ts) checks the authenticated account and membership. Only a published organisation document supplies defaults, never a draft or personal settings. A new session pins the product and revision. Later publishing and rollback affect new sessions only.

- **Standalone:** a verified instructor uses the instructor profile. Without a verified organisation the simulator retains its existing startup behaviour. A fresh launch does not restore a previous session's display.
- **Simulation and Classroom:** the instructor starts the session with a single revision. The session carries the two profiles, not cross-device live edits. In V3, attach and follow return only the viewer's profile. An instructor's explicit candidate command or a scenario command takes precedence over startup defaults. Commands retain their existing scope, generation and ordering.
- **Remote:** the assignment carries the issuer's pin. Each learner uses the candidate profile without a configuration lookup. The accepted assignment and learner, not an invitation code, scope recovery.
- **Slave displays:** the shared selector resolves the controlling role's profile; there is no third profile or control permission. The current launcher only plans separate read-only displays and Classroom connections. This release adds no device transport. A future linked slave must mirror its controller's current selection, not fetch its own defaults.

[Local recovery](../src/configuration/useSessionDisplay.ts) uses the existing short-lived tab checkpoint. A matching session and role restore local choices, including an explicitly hidden monitor. V3 also checks the intervention session and generation. A simulator reset restores the pinned starting profile, not the latest publication. Authored monitoring and waveform selections override the starting profile, and existing learner locks and oesophageal-pressure restrictions still apply. The alarm-panel reset affects alarms only. No configuration change enables clinical actions, changes a model or grants candidate permissions.

Run `node scripts/display-configuration-regression.mjs`, `node scripts/settings-database-regression.mjs`, `npm run build` and `npm run test:geometry`. The database fixture uses isolated PGlite; the room and monitor fixtures run locally without a preview.

## Session defaults and reset

[Organisation lookup](../src/configuration/organisationAlarms.ts) verifies the signed-in instructor's membership in the active organisation (first membership if none is selected). Only that organisation's published alarms apply. Personal publications and drafts are editor-only. Missing membership, unavailable storage, a missing migration, or a missing or invalid publication fall back to factory revision 0. [The pin](../src/configuration/alarmPin.ts) contains only product, schema, revision, limits and priorities. Learners need no access to the organisation's configuration records.

| Mode | When the revision is fixed | Where temporary limits live |
| --- | --- | --- |
| Standalone | Opening the simulator; reload restores the saved pin. | Same tab, product and scenario. A new navigation starts clean. |
| Simulation | Instructor starts the room or teaching session. V3 stores the pin for the room lifetime, not the reusable room ID. | Existing instructor authority and candidate permissions; MV shares only when enabled. Shared values recover from the session, not a local override. |
| Classroom | Instructor creates the teaching session. | Local to each participant, scoped by product, session and role. |
| Remote | Instructor issues an assignment. Its immutable scenario carries the pin, including for anonymous learners. Older assignments without a pin use factory values. | Same tab, assignment and learner. The reporting run ID can change on refresh. A fresh launch does not reuse the previous attempt's edits. |

[Session recovery](../src/configuration/useSessionAlarms.ts) uses the existing single-use pagehide checkpoint (under five minutes) for local values. Where navigation timing is available, only reloads can restore a checkpoint. Changing scope or leaving discards edits. An authored MV scenario can supply temporary limits; the panel reset still uses the pinned defaults. Existing product-wide alarm preferences are no longer read or written. Display recovery is separate from alarm recovery. Only the banner rank changes with a configured priority; severity, activation recency, independent measurement highlights and cleared-message retention keep their existing rules.

Run `npm run build` for the regression suite and production bundle. The Settings tests cover isolated SQL permissions, the editor, published-only selection, reset, refresh and isolation. The MV and monitor panel fixtures and V3 room tests cover non-factory defaults and reconnects. No production database or simulator smoke test is required.

## Installation and access control

Settings v0.5.0.3 requires the [Display migration](../supabase/migrations/20270102120000_display_configuration.sql) after the [Settings migration](../supabase/migrations/20261229141429_organisation_configuration.sql) and the existing organisation migration. Without the RPC the page reports that storage is unavailable; it does not substitute browser storage. The existing Supabase client and instructor sign-in are used. No service key is needed in the browser.

The [adapter](../src/settings/ConfigurationRepository.ts) calls the authenticated, security-invoker `public.edusim_configuration` RPC. The private implementation derives the actor from `auth.uid()`, rejects anonymous accounts, checks the asserted actor and verifies current membership or personal ownership for each operation. It serialises writes by scope and module, rechecks organisation write access, checks both revision heads, and validates the whole document on the server. Direct table and sequence access is revoked for client roles; the private table has RLS enabled and no client policies. Only the authenticated RPC path grants access. The response is a single scope-bound snapshot, including history, and excludes other users' IDs. The database retains the author ID and timestamp on each surviving revision. Deleting the associated organisation or personal account cascades to its configuration.

Run `node scripts/settings-database-regression.mjs` to exercise the migration against isolated PGlite with synthetic JWT claims and the existing organisation policies, then mount the page in jsdom against that database. No live Supabase project is used. For a new section, add a typed contract, editor entry in [SettingsPage](../src/settings/SettingsPage.tsx), matching server-side schema validation and regression cases. A new payload version needs an explicit compatibility plan for existing revisions.

## Access audit and decisions

The audit covers the repository at v1.3.1.35, not live Supabase data or production policies.

- [InstructorAccountService](../src/teaching/account/InstructorAccountService.ts) verifies the signed-in user with Supabase Auth and distinguishes permanent email accounts from anonymous sessions. A teaching role is a session role, not a grant to administer a centre.
- [OrganisationService](../src/organisations/OrganisationService.ts) uses `owner`, `admin` and `instructor` memberships. The selected organisation in browser storage is a convenience, not proof of membership. [ProfileRepository](../src/profiles/ProfileRepository.ts) and the [organisation migration](../supabase/migrations/20261026_edusim_organisations.sql) already distinguish personal ownership from organisation administration. Use that distinction rather than inventing a platform-wide owner.
- [Instructor Settings](../src/teaching/instructor/InstructorSettingsController.tsx) saves contact details locally. Its [Supabase connection](../src/session/supabase.ts) selects a local override, deployment environment or built-in connection. Neither the connection nor the existing clinical profiles, presets or session settings are repositories for configuration revisions. Never store connection keys in configuration documents.

| Scope | Intended access | Lifetime |
| --- | --- | --- |
| Factory | Read-only bundled defaults | Application release |
| Organisation | Current members can read published defaults; the organisation's existing owners and admins can manage drafts and publish for that organisation only | Versioned per organisation and module |
| Instructor | Verified instructor can manage only their own private settings, including without an organisation | Versioned per user and module |
| Session | Explicit, temporary snapshot for the current session; existing mode-specific authority still applies | Session only; no persistent repository |

The [policy helper](../src/configuration/contracts.ts) checks the authenticated instructor ID against the membership user ID and target organisation ID. Its caller must supply verified identity and membership. It is not a security boundary. The adapter must derive the user from the authenticated request, verify active membership in the same backend, and enforce each operation server-side with row-level security or equivalent. Never accept role, identity or organisation membership from a configuration document. Anonymous participants cannot administer settings. No global publishing authority exists.

## Module and resolution contract

[The navigation](../src/settings/SettingsPage.tsx) lists page sections separately from [the registry](../src/configuration/index.ts), which maps stable module IDs to a typed factory, schema version and validator. History is another view of the same [scoped workspace](../src/settings/ConfigurationWorkspace.tsx), not a module. To activate a placeholder, add a typed contract, fresh factory values, exact validation, tests, a registry entry and a scoped editor. A label alone never enables persistence.

[Resolution](../src/configuration/resolve.ts) is a pure operation over explicitly supplied inputs. It does not discover a user, load settings or apply them to the simulator. The caller selects the applicable context and supplies only authorised records, not every record it can access.

1. Begin with a fresh, validated factory document at revision zero. An invalid factory is a programming error.
2. Consider the matching published organisation document, then the matching published personal document, then a matching temporary session snapshot. The last valid layer wins. A higher revision in a different scope does not change precedence.
3. Each layer is a **complete document**, never a partial patch. Do not combine thresholds or priorities across revisions. Missing layers are skipped. Invalid, foreign, draft or unsupported records are rejected as a unit and their scope is reported. The previous valid layer remains available.
4. The result is a detached copy. The session caller must retain the selected snapshot for the session instead of repeatedly resolving the latest publication. Publishing for an organisation does not change a running session or rewrite private documents.

The general resolver supports all four layers. The session integration supplies only the organisation publication and keeps edits separate from the pin. It does not change scenario permissions, assessment restrictions or the local silence policy.

## Alarms: schema 1

[The Alarms module](../src/configuration/alarms.ts) derives defaults from [the existing catalogue](../src/alarms/alarmConfig.json), [the typed alarm definitions](../src/alarms/alarmConfig.ts) and [the monitor limit adapter](../src/edumon/alarmLimits.mjs). See [the complete priority and limit table](../ALARM_CONFIGURATION.md).

| Field | Validation |
| --- | --- |
| `mvLimits` | All 11 existing fields. Finite, within panel ranges and on the control grid. Peak pressure cannot exceed the pressure limit. Ordered minimum/maximum pairs. Saved CO₂ bounds use whole units in 0–100; no new trigger. |
| `monitorLimits` | All eight existing low/high pairs, validated with the original grid and ordering checks. ICU projects only HR, MAP and SpO₂; Anaesth retains all eight. |
| `mvPriorities`, `monitorPriorities` | Exact catalogue keys; integers 1–10. The inactive oxygen-failure and preview-only BIS ranks are kept at factory values. Shared monitor ranks stay shared. |

The editor contract covers limits and banner order only. Labels, severity, fixed SpO₂ trigger, activation, escalation, visibility, retention and sounds remain in the existing definitions. Configuration documents reject incomplete data, unknown keys and off-grid values.

## Persistence and versioning

[ConfigurationRepository](../src/configuration/contracts.ts) is implemented by the Settings adapter. Each instance is bound to one authenticated backend, one module and one persistent scope. Do not share caches across projects, users or organisations. Factory and session scopes cannot be persisted through this interface.

- `schemaVersion` identifies the payload format, independent of the app release. A new incompatible shape needs an explicit migration. Never infer missing keys or silently upgrade an unknown version.
- `revision` is a positive safe integer within a module and scope. Draft and published sequences are separate. Zero means no existing record in a write precondition. A draft also records its published base revision.
- Read the current published document separately from drafts. The history contains immutable published revisions. The adapter validates the typed envelopes and exposes publication dates and rollback sources for the history view.
- Saving a draft validates the full document and compares both expected revisions. Publishing checks both heads and the draft base atomically, appends a new published revision and consumes the draft. Stale writes must fail rather than overwrite newer changes. Rollback validates a previous revision and republishes its values as a new revision; it never rewrites history. A draft based on an older publication must be reviewed again.
- Only the Settings page writes configuration. Simulators read published defaults at the session boundary and never write overrides to the configuration repository.

Run `node scripts/configuration-regression.mjs` for the isolated contract checks or `npm run build` for the full regression suite, TypeScript, production build and offline shell checks.
