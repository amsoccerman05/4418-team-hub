-- Explicit manager setup for the required 2027 kickoff only. No roster reads are returned.
begin;

create function team_attendance_private.setup_2027_kickoff(apply_changes boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  entry record;
  m record;
  existing_phase text;
  overlap_count integer;
  state text;
  preview jsonb := '[]'::jsonb;
  confirmed_id uuid;
begin
  if auth.uid() is null or not team_attendance_private.manager() then
    raise exception 'Attendance leadership required' using errcode='42501';
  end if;
  if apply_changes is null then raise exception 'Choose Preview or Add meetings'; end if;
  -- Same lock as regular meeting creation and shift designation.
  if apply_changes then perform pg_advisory_xact_lock(4418,10); end if;
  if auth.uid() is null or not team_attendance_private.manager() then
    raise exception 'Attendance leadership required' using errcode='42501';
  end if;

  for entry in select * from (values
      ('2027-01-09'::date, '2027-01-09T09:00:00-07:00'::timestamptz, '2027-01-09T16:00:00-07:00'::timestamptz, 'Team kickoff'::text, null::text)
  ) as schedule(local_day, starts, ends, title, phase) order by local_day
  loop
    select count(*) into overlap_count from public.team_meetings x
    where x.starts_at < entry.ends and x.ends_at > entry.starts;
    if overlap_count = 0 then
      state := case when entry.starts <= clock_timestamp() + interval '30 minutes'
                    then 'conflict' else 'new' end;
    elsif overlap_count = 1 then
      select x.id,x.starts_at,x.ends_at,x.title,x.meeting_type,x.requirement,x.status into m from public.team_meetings x
      where x.starts_at < entry.ends and x.ends_at > entry.starts;
      select p.phase into existing_phase
      from team_attendance_private.season_plan_meetings p where p.meeting_id=m.id;
      state := case when (m.starts_at,m.ends_at,m.title,m.meeting_type,m.requirement)
                  is not distinct from (entry.starts,entry.ends,entry.title,'other'::text,'active'::text)
                 and existing_phase is not distinct from entry.phase and m.status <> 'cancelled' then 'existing'
                    else 'conflict' end;
    else state := 'conflict';
    end if;

    if apply_changes and state='conflict' then
      raise exception 'Kickoff conflicts with an existing meeting. Nothing was changed. (%)',entry.local_day;
    elsif apply_changes and state='new' then
      confirmed_id := (public.team_attendance_manage('create',jsonb_build_object(
        'title',entry.title,'meeting_type','other','requirement','active',
        'starts_at',entry.starts,'ends_at',entry.ends,
        'areas','[]'::jsonb,'selected_students','[]'::jsonb
      ))->>'id')::uuid;
      if confirmed_id is null then raise exception 'Meeting creation did not return an ID'; end if;
      state := 'created';
    end if;

    preview := preview || jsonb_build_array(jsonb_build_object(
      'date',entry.local_day,'title',entry.title,'start',entry.starts,
      'end',entry.ends,'shift_managed',entry.phase is not null,'state',state));
  end loop;
  return preview;
end
$$;
revoke all on function team_attendance_private.setup_2027_kickoff(boolean) from public,anon,authenticated;
grant execute on function team_attendance_private.setup_2027_kickoff(boolean) to authenticated;

create function public.team_attendance_setup_2027_kickoff(apply_changes boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select team_attendance_private.setup_2027_kickoff(apply_changes)
$$;
revoke all on function public.team_attendance_setup_2027_kickoff(boolean) from public,anon,authenticated;
grant execute on function public.team_attendance_setup_2027_kickoff(boolean) to authenticated;

commit;