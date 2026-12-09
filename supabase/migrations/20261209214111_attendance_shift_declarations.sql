-- Append-only student shift declarations. No existing attendance policy, records,
-- rosters or permissions are altered. Approvals do not change meeting requirements.
begin;

create function team_attendance_private.valid_weekly_shifts(p jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare item jsonb; weekday integer; start_min integer; end_min integer; seen integer[] := '{}';
begin
  if jsonb_typeof(p) is distinct from 'array' then return false; end if;
  if jsonb_array_length(p) not between 1 and 7 then return false; end if;
  for item in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(item) is distinct from 'object' then return false; end if;
    if not (item ?& array['day','start','end']) or item - array['day','start','end'] <> '{}'::jsonb then return false; end if;
    if jsonb_typeof(item->'day') <> 'number' or jsonb_typeof(item->'start') <> 'number' or jsonb_typeof(item->'end') <> 'number'
      or item->>'day' !~ '^[1-7]$' or item->>'start' !~ '^[0-9]{1,4}$' or item->>'end' !~ '^[0-9]{1,4}$'
    then return false; end if;
    weekday := (item->>'day')::integer; start_min := (item->>'start')::integer; end_min := (item->>'end')::integer;
    if weekday = any(seen) or start_min >= end_min or end_min >= 1440 then return false; end if;
    seen := array_append(seen,weekday);
  end loop;
  return true;
end $$;
revoke all on function team_attendance_private.valid_weekly_shifts(jsonb) from public, anon;
grant execute on function team_attendance_private.valid_weekly_shifts(jsonb) to authenticated;

create table public.team_attendance_shift_declarations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null default auth.uid() references public.profiles(id),
  commitment text not null check (commitment in ('full_time','part_time')),
  effective_week date not null check (isfinite(effective_week) and extract(isodow from effective_week) = 1),
  shifts jsonb not null check (team_attendance_private.valid_weekly_shifts(shifts)),
  status text not null default 'pending' check (status in ('pending','approved','changes_requested','withdrawn')),
  decision text check (decision in ('check_hours','check_times','talk_to_mentor')),
  submitted_at timestamptz not null default statement_timestamp(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id),
  check ((status = 'changes_requested') = (decision is not null)),
  check ((status in ('approved','changes_requested')) = (reviewed_at is not null and reviewed_by is not null)),
  check (reviewed_by is null or reviewed_by <> student_id)
);

create unique index attendance_shift_one_pending
  on public.team_attendance_shift_declarations(student_id) where status = 'pending';
create index attendance_shift_student_week
  on public.team_attendance_shift_declarations(student_id,effective_week desc, submitted_at desc);

create function team_attendance_private.stamp_shift_declaration() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.status <> 'pending' or new.status = 'pending' then
    raise exception 'Only a pending declaration can be decided or withdrawn' using errcode = '23514';
  end if;
  if new.status in ('approved','changes_requested') then
    new.reviewed_at := statement_timestamp();
    new.reviewed_by := auth.uid();
  end if;
  return new;
end $$;
revoke all on function team_attendance_private.stamp_shift_declaration() from public, anon, authenticated;
create trigger attendance_shift_stamp_update
  before update on public.team_attendance_shift_declarations
  for each row execute function team_attendance_private.stamp_shift_declaration();

alter table public.team_attendance_shift_declarations enable row level security;
revoke all on public.team_attendance_shift_declarations from public, anon, authenticated;
-- The owner must match the login identity. Callers cannot create a pre-approved row,
-- edit a declaration's
-- contents, set reviewer identity/timestamps, or delete a revision.
grant select on public.team_attendance_shift_declarations to authenticated;
grant insert (student_id,commitment,effective_week,shifts) on public.team_attendance_shift_declarations to authenticated;
grant update (status,decision) on public.team_attendance_shift_declarations to authenticated;

create policy attendance_shift_read on public.team_attendance_shift_declarations
for select to authenticated using (
  (select team_attendance_private.manager())
  or (student_id = (select auth.uid()) and (select team_attendance_private.participant()))
);
create policy attendance_shift_submit on public.team_attendance_shift_declarations
for insert to authenticated with check (
  student_id = (select auth.uid()) and (select team_attendance_private.participant())
  and status = 'pending' and effective_week between
  date_trunc('week',statement_timestamp() at time zone 'America/Denver')::date
  and (statement_timestamp() at time zone 'America/Denver')::date + 366
);
create policy attendance_shift_withdraw on public.team_attendance_shift_declarations
for update to authenticated using (
  student_id = (select auth.uid()) and (select team_attendance_private.participant()) and status = 'pending'
) with check (
  student_id = (select auth.uid()) and (select team_attendance_private.participant()) and status = 'withdrawn'
);
create policy attendance_shift_review on public.team_attendance_shift_declarations
for update to authenticated using (
  student_id <> (select auth.uid()) and (select team_attendance_private.manager()) and status = 'pending'
) with check (
  student_id <> (select auth.uid()) and (select team_attendance_private.manager())
  and status in ('approved','changes_requested') and reviewed_by = (select auth.uid())
);

commit;
