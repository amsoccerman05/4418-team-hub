-- Add Jan 9 to the roster-free manager schedule setup.
-- Reuses the reviewed regular-season importer; no meetings are written by this migration.
begin;

create function team_attendance_private.import_2027_complete_schedule(apply_changes boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  starts constant timestamptz := '2027-01-09T09:00:00-07:00'::timestamptz;
  ends constant timestamptz := '2027-01-09T16:00:00-07:00'::timestamptz;
  kickoff_title constant text := 'Team kickoff';
  overlap_count integer;
  exact_match boolean;
  kickoff_state text;
  confirmed_id uuid;
  regular_rows jsonb;
begin
  if auth.uid() is null or not team_attendance_private.manager() then
    raise exception 'Attendance leadership required' using errcode='42501';
  end if;
  if apply_changes is null then raise exception 'Choose Preview or Add meetings'; end if;
  if apply_changes then perform pg_advisory_xact_lock(4418,10); end if;
  if auth.uid() is null or not team_attendance_private.manager() then
    raise exception 'Attendance leadership required' using errcode='42501';
  end if;

  -- Match meeting metadata only. A concurrent or custom overlapping meeting
  -- is a conflict, never a reason to overwrite it or create a duplicate.
  select count(*)::integer, coalesce(bool_and(
      (m.starts_at,m.ends_at,m.title,m.meeting_type,m.requirement)
        is not distinct from (starts,ends,kickoff_title,'other'::text,'active'::text)
      and p.phase is null
    ),false) into overlap_count,exact_match
  from public.team_meetings m
  left join team_attendance_private.season_plan_meetings p on p.meeting_id=m.id
  where m.starts_at < ends and m.ends_at > starts;

  kickoff_state := case when overlap_count=0 then
    case when starts <= clock_timestamp() + interval '30 minutes' then 'conflict' else 'new' end
    when overlap_count=1 and exact_match then 'existing' else 'conflict' end;

  if apply_changes and kickoff_state='conflict' then
    raise exception 'Schedule conflict on 2027-01-09. No meetings were added.';
  end if;

  -- The existing importer keeps its own lock, role and conflict checks.
  -- Either all new meetings and the kickoff succeed together or all roll back.
  regular_rows := team_attendance_private.import_2027_build_schedule(apply_changes);

  if apply_changes and kickoff_state='new' then
    confirmed_id := (public.team_attendance_manage('create',jsonb_build_object(
      'title',kickoff_title,'meeting_type','other','requirement','active',
      'starts_at',starts,'ends_at',ends,'areas','[]'::jsonb,'selected_students','[]'::jsonb
    ))->>'id')::uuid;
    if confirmed_id is null then raise exception 'Meeting creation did not return an ID'; end if;
    -- No season-plan designation: kickoff is independently required for all
    -- active Attendance participants, not made optional by a shift schedule.
    kickoff_state := 'created';
  end if;

  return jsonb_build_array(jsonb_build_object(
    'date','2027-01-09','title',kickoff_title,'start',starts,'end',ends,
    'shift_managed',false,'required',true,'state',kickoff_state
  )) || regular_rows;
end
$$;
revoke all on function team_attendance_private.import_2027_complete_schedule(boolean) from public,anon,authenticated;
grant execute on function team_attendance_private.import_2027_complete_schedule(boolean) to authenticated;

create function public.team_attendance_import_2027_complete_schedule(apply_changes boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select team_attendance_private.import_2027_complete_schedule(apply_changes)
$$;
revoke all on function public.team_attendance_import_2027_complete_schedule(boolean) from public,anon,authenticated;
grant execute on function public.team_attendance_import_2027_complete_schedule(boolean) to authenticated;

commit;
