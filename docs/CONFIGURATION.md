# loppjuSIM Configuration — Settings v0.5.0.0

The v1.3.1.36 configuration foundation now has a dashboard editor. **Alarms** is the only registered section. The [module version registry](../src/moduleVersions.ts) tracks Settings independently of the overall application release (v1.3.1.38), payload schema (1) and user revisions. Other module versions are deferred. No simulator imports the Settings adapter.

## Using the page

Open **Dashboard → Configuration** (`/settings`) and sign in with an instructor account. Select the organisation or **Personal settings**. The page uses the active organisation if it is still available, otherwise the first available organisation or personal scope. Personal settings are private, not a copy of the organisation document. The editor loads the selected scope's draft, its latest publication, or factory defaults, in that order. Members without organisation write access see published values or defaults, never the organisation draft.

- Choose **Anaesth**, **MV** or **ICU**. One document covers all three. The ICU subset shares the corresponding Anaesth limits and banner priorities; the page marks these fields. MV is independent. A larger integer (1–10) means higher banner priority. Severity and activation recency remain the existing tie-breakers. Fixed and inactive entries are not editable.
- **Save draft** stores the complete validated document. One draft per module and scope is shared by the organisation's authorised editors, or private to the individual instructor. **Discard draft** removes only that draft. Unsaved edits are not saved automatically.
- **Publish** confirms and consumes the saved draft. **Revision history** shows the stored revisions, dates and rollback sources. **View** opens a read-only snapshot. **Roll back** requires no pending edits or draft, confirms the chosen earlier revision and publishes a new revision with its values.
- **Restore factory defaults** replaces all three sets in the current editor only. It never writes directly, deletes history or changes a simulator panel. Save and publish to persist the reset. A concurrent change requires a reload before editing again.
- **No live integration:** neither drafting nor publishing modifies existing saved limits, active alarms, session state, or future simulations. Applying publications to simulations needs a separate decision and implementation.

## Installation and access control

The [Settings migration](../supabase/migrations/20261229141429_organisation_configuration.sql) is prepared, **not applied to production**. Before enabling persistence, review and apply it in the target database after the existing organisation migration, using the project's migration process. Without the RPC the page reports that storage is unavailable; it does not substitute browser storage. The existing Supabase client and instructor sign-in are used. No service key is needed in the browser.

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

[The registry](../src/configuration/index.ts) maps stable module IDs to a typed factory, schema version and validator. Adding a section requires its own data type, fresh factory values, exact validation, tests and a registry entry. General, Displays, Simulation, Sessions, Scenarios, Assessment and Permissions are future options only. None is registered or connected.

[Resolution](../src/configuration/resolve.ts) is a pure operation over explicitly supplied inputs. It does not discover a user, load settings or apply them to the simulator. The caller selects the applicable context and supplies only authorised records, not every record it can access.

1. Begin with a fresh, validated factory document at revision zero. An invalid factory is a programming error.
2. Consider the matching published organisation document, then the matching published personal document, then a matching temporary session snapshot. The last valid layer wins. A higher revision in a different scope does not change precedence.
3. Each layer is a **complete document**, never a partial patch. Do not combine thresholds or priorities across revisions. Missing layers are skipped. Invalid, foreign, draft or unsupported records are rejected as a unit and their scope is reported. The previous valid layer remains available.
4. The result is a detached copy. A future caller must retain the selected snapshot for the session instead of repeatedly resolving the latest publication. Publishing for an organisation does not change a running session or rewrite private documents.

This order describes configuration selection only. It does not supersede a scenario, existing saved limits, the current panel reset, candidate permissions or the session protocol. Standalone and Remote (self-directed) settings remain local. Simulation uses the existing instructor authority and MV sharing option. Classroom (Teaching) retains local settings. Silence is not a configuration field. Any future integration must preserve those boundaries, including recovery and assessment restrictions.

## Alarms: schema 1

[The Alarms module](../src/configuration/alarms.ts) derives defaults from [the existing catalogue](../src/alarms/alarmConfig.json), [the typed alarm definitions](../src/alarms/alarmConfig.ts) and [the monitor limit adapter](../src/edumon/alarmLimits.mjs). See [the complete priority and limit table](../ALARM_CONFIGURATION.md).

| Field | Validation |
| --- | --- |
| `mvLimits` | All 11 existing fields. Finite, within panel ranges and on the control grid. Peak pressure cannot exceed the pressure limit. Ordered minimum/maximum pairs. Saved CO₂ bounds use whole units in 0–100; no new trigger. |
| `monitorLimits` | All eight existing low/high pairs, validated with the original grid and ordering checks. ICU projects only HR, MAP and SpO₂; Anaesth retains all eight. |
| `mvPriorities`, `monitorPriorities` | Exact catalogue keys; integers 1–10. The inactive oxygen-failure and preview-only BIS ranks are kept at factory values. Shared monitor ranks stay shared. |

The editor contract covers limits and banner order only. Labels, severity, fixed SpO₂ trigger, activation, escalation, visibility, retention and sounds remain in the existing definitions. A saved simulator profile can still use its existing restore logic. Configuration documents instead reject incomplete data, unknown keys and off-grid values.

## Persistence and versioning

[ConfigurationRepository](../src/configuration/contracts.ts) is implemented by the Settings adapter. Each instance is bound to one authenticated backend, one module and one persistent scope. Do not share caches across projects, users or organisations. Factory and session scopes cannot be persisted through this interface.

- `schemaVersion` identifies the payload format, independent of the app release. A new incompatible shape needs an explicit migration. Never infer missing keys or silently upgrade an unknown version.
- `revision` is a positive safe integer within a module and scope. Draft and published sequences are separate. Zero means no existing record in a write precondition. A draft also records its published base revision.
- Read the current published document separately from drafts. The history contains immutable published revisions. The adapter validates the typed envelopes and exposes publication dates and rollback sources for the history view.
- Saving a draft validates the full document and compares both expected revisions. Publishing checks both heads and the draft base atomically, appends a new published revision and consumes the draft. Stale writes must fail rather than overwrite newer changes. Rollback validates a previous revision and republishes its values as a new revision; it never rewrites history. A draft based on an older publication must be reviewed again.
- Only the Settings page invokes these operations. The simulators do not read configuration revisions.

Run `node scripts/configuration-regression.mjs` for the isolated contract checks or `npm run build` for the full regression suite, TypeScript, production build and offline shell checks.
