-- Settings v0.5.0.0. Requires the existing organisation membership migration.
-- No connection to the simulator, teaching rooms or saved alarm preferences.
create table private.edusim_configuration_revisions (
  scope_kind text not null check (scope_kind in ('organisation', 'instructor')),
  scope_id uuid not null,
  organisation_id uuid generated always as (case when scope_kind = 'organisation' then scope_id end) stored
    references public.edusim_organisations(id) on delete cascade,
  instructor_id uuid generated always as (case when scope_kind = 'instructor' then scope_id end) stored
    references auth.users(id) on delete cascade,
  module_id text not null,
  schema_version integer not null check (schema_version > 0),
  state text not null check (state in ('draft', 'published')),
  revision bigint not null check (revision between 1 and 9007199254740991),
  base_revision bigint not null check (base_revision >= 0),
  document jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  changed_by uuid references auth.users(id) on delete set null,
  restored_from bigint,
  primary key (scope_kind, scope_id, module_id, state, revision)
);
create unique index edusim_configuration_one_draft
  on private.edusim_configuration_revisions (scope_kind, scope_id, module_id) where state = 'draft';
alter table private.edusim_configuration_revisions enable row level security;
revoke all on private.edusim_configuration_revisions from public, anon, authenticated;
-- Never reuse a consumed draft number, even after publication or discard.
create sequence private.edusim_configuration_draft_id maxvalue 9007199254740991;
revoke all on sequence private.edusim_configuration_draft_id from public, anon, authenticated;

-- Schema 1 mirrors src/configuration/alarms.ts. Every range is inclusive:
-- [minimum, maximum, increment]. Fixed ranks use equal minimum and maximum.
create function private.edusim_alarm_configuration_valid(p_values jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  spec constant jsonb := $spec$
  {
    "mvLimits": {"pressureLimit": [5, 60, 1], "peakPressure": [0, 60, 1], "apneaTime": [15, 120, 5], "co2Min": [0, 100, 1], "co2Max": [0, 100, 1], "minuteVentilationMin": [0, 20, 0.5], "minuteVentilationMax": [0, 20, 0.5], "tidalVolumeMin": [0, 1000, 10], "tidalVolumeMax": [0, 1000, 10], "respiratoryRateMin": [0, 40, 1], "respiratoryRateMax": [0, 40, 1]},
    "monitorLimits": {"heartRateLow": [20, 250, 1], "heartRateHigh": [20, 250, 1], "systolicLow": [40, 220, 1], "systolicHigh": [40, 220, 1], "diastolicLow": [20, 140, 1], "diastolicHigh": [20, 140, 1], "mapLow": [20, 180, 1], "mapHigh": [20, 180, 1], "spo2Low": [50, 100, 1], "spo2High": [50, 100, 1], "etco2Low": [0, 120, 1], "etco2High": [0, 120, 1], "respiratoryRateLow": [0, 40, 1], "respiratoryRateHigh": [0, 40, 1], "temperatureLow": [30, 42, 0.1], "temperatureHigh": [30, 42, 0.1]},
    "mvPriorities": {"apnea": [1, 10, 1], "pressureLimit": [1, 10, 1], "pressure": [1, 10, 1], "minuteVentilationLow": [1, 10, 1], "minuteVentilationHigh": [1, 10, 1], "tidalVolumeLow": [1, 10, 1], "tidalVolumeHigh": [1, 10, 1], "respiratoryRateLow": [1, 10, 1], "respiratoryRateHigh": [1, 10, 1], "spo2Low": [1, 10, 1], "oxygenFailure": [10, 10, 1]},
    "monitorPriorities": {"asystole": [1, 10, 1], "vf": [1, 10, 1], "spo2Low": [1, 10, 1], "spo2High": [1, 10, 1], "heartRateLow": [1, 10, 1], "heartRateHigh": [1, 10, 1], "mapLow": [1, 10, 1], "mapHigh": [1, 10, 1], "nibpMapLow": [1, 10, 1], "nibpMapHigh": [1, 10, 1], "systolicLow": [1, 10, 1], "systolicHigh": [1, 10, 1], "diastolicLow": [1, 10, 1], "diastolicHigh": [1, 10, 1], "nibpSYSLow": [1, 10, 1], "nibpSYSHigh": [1, 10, 1], "nibpDIALow": [1, 10, 1], "nibpDIAHigh": [1, 10, 1], "etco2Low": [1, 10, 1], "etco2High": [1, 10, 1], "respiratoryRateLow": [1, 10, 1], "respiratoryRateHigh": [1, 10, 1], "temperatureLow": [1, 10, 1], "temperatureHigh": [1, 10, 1], "bisLow": [3, 3, 1], "bisHigh": [3, 3, 1]}
  }
  $spec$::jsonb;
  section record;
  field record;
  n numeric;
begin
  if jsonb_typeof(p_values) is distinct from 'object' or
     (select count(*) from jsonb_object_keys(p_values)) <> 4 then return false; end if;
  for section in select * from jsonb_each(spec) loop
    if jsonb_typeof(p_values -> section.key) is distinct from 'object' or
       (select count(*) from jsonb_object_keys(p_values -> section.key)) <>
       (select count(*) from jsonb_object_keys(section.value)) then return false; end if;
    for field in select * from jsonb_each(section.value) loop
      if jsonb_typeof(p_values -> section.key -> field.key) is distinct from 'number' then return false; end if;
      n := (p_values -> section.key ->> field.key)::numeric;
      if n < (field.value ->> 0)::numeric or n > (field.value ->> 1)::numeric or
         mod(n - (field.value ->> 0)::numeric, (field.value ->> 2)::numeric) <> 0 then return false; end if;
    end loop;
  end loop;
  if (p_values #>> '{mvLimits,peakPressure}')::numeric > (p_values #>> '{mvLimits,pressureLimit}')::numeric
    then return false; end if;
  for field in select * from jsonb_each(p_values -> 'mvLimits') where key like '%Min' loop
    if field.value::numeric > (p_values -> 'mvLimits' ->> (left(field.key, -3) || 'Max'))::numeric
      then return false; end if;
  end loop;
  for field in select * from jsonb_each(p_values -> 'monitorLimits') where key like '%Low' loop
    if field.value::numeric > (p_values -> 'monitorLimits' ->> (left(field.key, -3) || 'High'))::numeric
      then return false; end if;
  end loop;
  return true;
end;
$$;
revoke all on function private.edusim_alarm_configuration_valid(jsonb) from public, anon, authenticated;

-- The private function is the sole writer. The exposed RPC below is an
-- invoker. No client gets table or sequence privileges, including via REST.
create function private.edusim_configuration_request(
  p_actor uuid, p_kind text, p_scope uuid, p_module text, p_schema integer, p_action text,
  p_expected_published bigint, p_expected_draft bigint, p_values jsonb, p_target bigint
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  member_role text;
  can_write boolean := false;
  current_revision bigint := 0;
  draft private.edusim_configuration_revisions%rowtype;
  payload jsonb;
  result jsonb;
begin
  if actor is null or actor is distinct from p_actor or not private.edusim_is_permanent_user()
    or nullif(btrim(auth.jwt() ->> 'email'), '') is null or p_scope is null then
    raise exception 'Instructor authentication required' using errcode = '42501';
  end if;
  if p_kind = 'organisation' then
    member_role := private.edusim_organisation_role(p_scope);
    if member_role is null then raise exception 'Organisation access denied' using errcode = '42501'; end if;
    can_write := member_role in ('owner', 'admin');
  elsif p_kind = 'instructor' and p_scope = actor then
    can_write := true;
  else
    raise exception 'Configuration access denied' using errcode = '42501';
  end if;
  if p_module is distinct from 'alarms' or p_schema is distinct from 1 or
     p_action is null or p_action not in ('read', 'save', 'publish', 'rollback', 'discard') then
    raise exception 'Unsupported configuration request' using errcode = '22023';
  end if;

  if p_action <> 'read' then
    if not can_write then raise exception 'Configuration is read-only' using errcode = '42501'; end if;
    -- Serialize concurrent first writes as well as updates. Recheck access
    -- after waiting for the lock, before looking at any private settings.
    perform pg_advisory_xact_lock(hashtextextended('edusim.settings:' || p_kind || ':' || p_scope || ':' || p_module, 0));
    if p_kind = 'organisation' and coalesce(private.edusim_organisation_role(p_scope), '') not in ('owner', 'admin') then
      raise exception 'Organisation access denied' using errcode = '42501';
    end if;
    select coalesce(max(revision), 0) into current_revision
    from private.edusim_configuration_revisions
    where scope_kind = p_kind and scope_id = p_scope and module_id = p_module and state = 'published';
    select * into draft from private.edusim_configuration_revisions
    where scope_kind = p_kind and scope_id = p_scope and module_id = p_module and state = 'draft';
    if p_expected_published is distinct from current_revision or
       p_expected_draft is distinct from coalesce(draft.revision, 0) then
      raise exception 'Configuration changed. Reload before editing.' using errcode = '40001';
    end if;
    if p_action in ('publish', 'discard') and draft.revision is null then
      raise exception 'No draft exists' using errcode = '22023';
    end if;
    if p_action = 'rollback' then
      if draft.revision is not null then
        raise exception 'Publish or discard the draft before rollback' using errcode = '22023';
      end if;
      if p_target is null or p_target < 1 or p_target >= current_revision then
        raise exception 'Select an earlier revision' using errcode = '22023';
      end if;
      select document into payload from private.edusim_configuration_revisions
      where scope_kind = p_kind and scope_id = p_scope and module_id = p_module
        and state = 'published' and revision = p_target and schema_version = p_schema;
    elsif p_action = 'publish' then
      if draft.base_revision <> current_revision or draft.schema_version <> p_schema then
        raise exception 'Draft is stale' using errcode = '40001';
      end if;
      payload := draft.document;
    elsif p_action = 'save' then
      payload := p_values;
    end if;
    if p_action <> 'discard' and not private.edusim_alarm_configuration_valid(payload) then
      raise exception 'Invalid alarm configuration' using errcode = '22023';
    end if;
    if draft.revision is not null then
      delete from private.edusim_configuration_revisions
      where scope_kind = p_kind and scope_id = p_scope and module_id = p_module and state = 'draft';
    end if;
    if p_action <> 'discard' then
      insert into private.edusim_configuration_revisions
        (scope_kind, scope_id, module_id, schema_version, state, revision, base_revision, document, changed_by, restored_from)
      values (p_kind, p_scope, p_module, p_schema,
        case when p_action = 'save' then 'draft' else 'published' end,
        case when p_action = 'save' then nextval('private.edusim_configuration_draft_id') else current_revision + 1 end,
        current_revision, payload, actor, case when p_action = 'rollback' then p_target end);
    end if;
  end if;

  -- One consistent result, including after a write. Instructors never
  -- receive the organisation draft. Do not expose other users' identities.
  select jsonb_build_object('scopeKind', p_kind, 'scopeId', p_scope, 'moduleId', p_module,
    'schemaVersion', p_schema, 'canWrite', can_write,
    'revisions', coalesce(jsonb_agg(jsonb_build_object(
      'revision', revision, 'state', state, 'baseRevision', base_revision, 'values', document,
      'createdAt', created_at, 'restoredFrom', restored_from
    ) order by revision desc), '[]'::jsonb))
  into result from private.edusim_configuration_revisions
  where scope_kind = p_kind and scope_id = p_scope and module_id = p_module
    and (state = 'published' or can_write);
  return result;
end;
$$;
revoke all on function private.edusim_configuration_request(uuid,text,uuid,text,integer,text,bigint,bigint,jsonb,bigint)
  from public, anon, authenticated;
grant execute on function private.edusim_configuration_request(uuid,text,uuid,text,integer,text,bigint,bigint,jsonb,bigint)
  to authenticated;

create function public.edusim_configuration(
  p_actor uuid, p_kind text, p_scope uuid, p_module text, p_schema integer, p_action text,
  p_expected_published bigint default null, p_expected_draft bigint default null,
  p_values jsonb default null, p_target bigint default null
) returns jsonb language sql volatile security invoker set search_path = '' as $$
  select private.edusim_configuration_request(p_actor, p_kind, p_scope, p_module, p_schema,
    p_action, p_expected_published, p_expected_draft, p_values, p_target)
$$;
revoke all on function public.edusim_configuration(uuid,text,uuid,text,integer,text,bigint,bigint,jsonb,bigint)
  from public, anon, authenticated;
grant execute on function public.edusim_configuration(uuid,text,uuid,text,integer,text,bigint,bigint,jsonb,bigint)
  to authenticated;
