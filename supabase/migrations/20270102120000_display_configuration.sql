-- Settings 0.5.0.3. Apply after 20261229141429_organisation_configuration.
-- No data rewrite or new grants. Existing clients continue to use alarms v1.
begin;
create function private.edusim_display_configuration_valid(p_values jsonb)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  product text;
  viewer text;
  profile jsonb;
  field text;
  signals constant jsonb := '["volume","co2","oesophagealPressure"]'::jsonb;
begin
  if jsonb_typeof(p_values) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(p_values)) <> 3 then return false; end if;
  foreach product in array array['anaesth', 'icu', 'mv'] loop
    if jsonb_typeof(p_values -> product) is distinct from 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(p_values -> product)) <> 2 then return false; end if;
    foreach viewer in array array['instructor', 'candidate'] loop
      profile := p_values -> product -> viewer;
      if jsonb_typeof(profile) is distinct from 'object' then return false; end if;
      if product = 'mv' then
        if (select count(*) from jsonb_object_keys(profile)) <> 2 or
           not (profile ? 'third' and profile ? 'fourth') or
           not (signals @> jsonb_build_array(profile -> 'third')) or
           (profile -> 'fourth' <> 'null'::jsonb and
             (not (signals @> jsonb_build_array(profile -> 'fourth')) or
              profile -> 'third' = profile -> 'fourth')) then return false; end if;
      else
        if (select count(*) from jsonb_object_keys(profile)) <> 4 then return false; end if;
        foreach field in array array['invasiveBloodPressure', 'bis', 'temperature', 'capnography'] loop
          if jsonb_typeof(profile -> field) is distinct from 'boolean' then return false; end if;
        end loop;
      end if;
    end loop;
  end loop;
  return true;
end;
$$;
revoke all on function private.edusim_display_configuration_valid(jsonb) from public, anon, authenticated;

-- Preserve the existing function identity, privileges, actor checks, per-module
-- locks, optimistic concurrency, revision history and tenant isolation.
create or replace function private.edusim_configuration_request(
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
  if p_module is null or p_module not in ('alarms', 'display') or p_schema is distinct from 1 or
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
    if p_action <> 'discard' and p_module = 'display' and not private.edusim_display_configuration_valid(payload) then
      raise exception 'Invalid display configuration' using errcode = '22023';
    end if;
    if p_action <> 'discard' and p_module = 'alarms' and not private.edusim_alarm_configuration_valid(payload) then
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
commit;
