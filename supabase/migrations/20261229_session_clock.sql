-- Optional transport for existing MV and monitor teaching sessions. No changes
-- to patient settings, member telemetry, session membership or permissions.
alter table public.teaching_sessions add column if not exists session_clock jsonb;

create or replace function public.guard_teaching_clock()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.session_clock is not distinct from old.session_clock then return new; end if;
  if old.instructor_id is distinct from auth.uid() or old.status = 'ended' then
    raise exception 'Only the current instructor may publish the clock' using errcode = '42501';
  end if;
  if new.session_clock is null or jsonb_typeof(new.session_clock) <> 'object'
    or not (new.session_clock ?& array['revision','generation','elapsedMs','originMs','paused','speed','mode'])
    or jsonb_typeof(new.session_clock->'paused') <> 'boolean'
    or jsonb_typeof(new.session_clock->'speed') <> 'number'
    or jsonb_typeof(new.session_clock->'mode') <> 'string'
    or jsonb_typeof(new.session_clock->'revision') <> 'number'
    or jsonb_typeof(new.session_clock->'elapsedMs') <> 'number'
    or jsonb_typeof(new.session_clock->'originMs') <> 'number'
    or jsonb_typeof(new.session_clock->'generation') <> 'number'
    or (new.session_clock->>'revision')::bigint < 1
    or (new.session_clock->>'generation')::bigint < 0
    or (new.session_clock->>'elapsedMs')::numeric < 0
    or (new.session_clock->>'originMs')::numeric < 0
    or (new.session_clock->>'speed')::numeric not in (0.5, 1, 1.5, 2, 4)
    or new.session_clock->>'mode' not in ('simulation', 'teaching') then
    raise exception 'Invalid session clock';
  end if;
  if old.session_clock is not null and (
    (new.session_clock->>'revision')::bigint <= (old.session_clock->>'revision')::bigint
    or (new.session_clock->>'generation')::bigint < (old.session_clock->>'generation')::bigint
  ) then
    -- A late update must not overwrite the latest anchor or discard other fields.
    new.session_clock := old.session_clock;
  end if;
  return new;
end;
$$;
drop trigger if exists guard_teaching_clock on public.teaching_sessions;
create trigger guard_teaching_clock before update of session_clock on public.teaching_sessions
for each row execute function public.guard_teaching_clock();
