-- Temporary, fixed 2027 schedule setup. No roster reads are returned.
begin;

create function team_attendance_private.import_2027_build_schedule(apply_changes boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  entry record;
  m public.team_meetings;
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
      ('2027-01-10'::date, '2027-01-10T09:00:00-07:00'::timestamptz, '2027-01-10T16:00:00-07:00'::timestamptz, 'Kickoff planning meeting'::text, null::text),
      ('2027-01-11'::date, '2027-01-11T17:30:00-07:00'::timestamptz, '2027-01-11T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-12'::date, '2027-01-12T17:30:00-07:00'::timestamptz, '2027-01-12T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-14'::date, '2027-01-14T17:30:00-07:00'::timestamptz, '2027-01-14T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-15'::date, '2027-01-15T17:30:00-07:00'::timestamptz, '2027-01-15T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-16'::date, '2027-01-16T09:00:00-07:00'::timestamptz, '2027-01-16T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-19'::date, '2027-01-19T17:30:00-07:00'::timestamptz, '2027-01-19T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-21'::date, '2027-01-21T17:30:00-07:00'::timestamptz, '2027-01-21T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-22'::date, '2027-01-22T17:30:00-07:00'::timestamptz, '2027-01-22T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-23'::date, '2027-01-23T09:00:00-07:00'::timestamptz, '2027-01-23T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-25'::date, '2027-01-25T17:30:00-07:00'::timestamptz, '2027-01-25T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-26'::date, '2027-01-26T17:30:00-07:00'::timestamptz, '2027-01-26T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-28'::date, '2027-01-28T17:30:00-07:00'::timestamptz, '2027-01-28T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-29'::date, '2027-01-29T17:30:00-07:00'::timestamptz, '2027-01-29T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-01-30'::date, '2027-01-30T09:00:00-07:00'::timestamptz, '2027-01-30T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-01'::date, '2027-02-01T17:30:00-07:00'::timestamptz, '2027-02-01T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-02'::date, '2027-02-02T17:30:00-07:00'::timestamptz, '2027-02-02T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-04'::date, '2027-02-04T17:30:00-07:00'::timestamptz, '2027-02-04T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-05'::date, '2027-02-05T17:30:00-07:00'::timestamptz, '2027-02-05T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-06'::date, '2027-02-06T09:00:00-07:00'::timestamptz, '2027-02-06T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-08'::date, '2027-02-08T17:30:00-07:00'::timestamptz, '2027-02-08T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-09'::date, '2027-02-09T17:30:00-07:00'::timestamptz, '2027-02-09T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-11'::date, '2027-02-11T17:30:00-07:00'::timestamptz, '2027-02-11T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-12'::date, '2027-02-12T17:30:00-07:00'::timestamptz, '2027-02-12T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-13'::date, '2027-02-13T09:00:00-07:00'::timestamptz, '2027-02-13T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-16'::date, '2027-02-16T17:30:00-07:00'::timestamptz, '2027-02-16T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-18'::date, '2027-02-18T17:30:00-07:00'::timestamptz, '2027-02-18T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-19'::date, '2027-02-19T17:30:00-07:00'::timestamptz, '2027-02-19T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-20'::date, '2027-02-20T09:00:00-07:00'::timestamptz, '2027-02-20T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-22'::date, '2027-02-22T17:30:00-07:00'::timestamptz, '2027-02-22T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-23'::date, '2027-02-23T17:30:00-07:00'::timestamptz, '2027-02-23T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-25'::date, '2027-02-25T17:30:00-07:00'::timestamptz, '2027-02-25T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-26'::date, '2027-02-26T17:30:00-07:00'::timestamptz, '2027-02-26T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-02-27'::date, '2027-02-27T09:00:00-07:00'::timestamptz, '2027-02-27T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-01'::date, '2027-03-01T17:30:00-07:00'::timestamptz, '2027-03-01T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-02'::date, '2027-03-02T17:30:00-07:00'::timestamptz, '2027-03-02T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-04'::date, '2027-03-04T17:30:00-07:00'::timestamptz, '2027-03-04T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-05'::date, '2027-03-05T17:30:00-07:00'::timestamptz, '2027-03-05T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-06'::date, '2027-03-06T09:00:00-07:00'::timestamptz, '2027-03-06T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-08'::date, '2027-03-08T17:30:00-07:00'::timestamptz, '2027-03-08T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-09'::date, '2027-03-09T17:30:00-07:00'::timestamptz, '2027-03-09T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-11'::date, '2027-03-11T17:30:00-07:00'::timestamptz, '2027-03-11T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-12'::date, '2027-03-12T17:30:00-07:00'::timestamptz, '2027-03-12T21:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-13'::date, '2027-03-13T09:00:00-07:00'::timestamptz, '2027-03-13T16:00:00-07:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-22'::date, '2027-03-22T17:30:00-06:00'::timestamptz, '2027-03-22T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-23'::date, '2027-03-23T17:30:00-06:00'::timestamptz, '2027-03-23T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-25'::date, '2027-03-25T17:30:00-06:00'::timestamptz, '2027-03-25T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-26'::date, '2027-03-26T17:30:00-06:00'::timestamptz, '2027-03-26T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-27'::date, '2027-03-27T09:00:00-06:00'::timestamptz, '2027-03-27T16:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-29'::date, '2027-03-29T17:30:00-06:00'::timestamptz, '2027-03-29T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-03-30'::date, '2027-03-30T17:30:00-06:00'::timestamptz, '2027-03-30T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-04-01'::date, '2027-04-01T17:30:00-06:00'::timestamptz, '2027-04-01T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-04-02'::date, '2027-04-02T17:30:00-06:00'::timestamptz, '2027-04-02T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-04-03'::date, '2027-04-03T09:00:00-06:00'::timestamptz, '2027-04-03T16:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-04-05'::date, '2027-04-05T17:30:00-06:00'::timestamptz, '2027-04-05T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text),
      ('2027-04-06'::date, '2027-04-06T17:30:00-06:00'::timestamptz, '2027-04-06T21:00:00-06:00'::timestamptz, 'Build season meeting'::text, 'build'::text)
  ) as schedule(local_day, starts, ends, title, phase) order by local_day
  loop
    select count(*) into overlap_count from public.team_meetings x
    where x.starts_at < entry.ends and x.ends_at > entry.starts;
    if overlap_count = 0 then
      state := case when entry.starts <= clock_timestamp() + interval '30 minutes'
                    then 'conflict' else 'new' end;
    elsif overlap_count = 1 then
      select x.* into m from public.team_meetings x
      where x.starts_at < entry.ends and x.ends_at > entry.starts;
      select p.phase into existing_phase
      from team_attendance_private.season_plan_meetings p where p.meeting_id=m.id;
      state := case when (m.starts_at,m.ends_at,m.title,m.meeting_type,m.requirement)
                  is not distinct from (entry.starts,entry.ends,entry.title,'other'::text,'optional'::text)
                 and existing_phase is not distinct from entry.phase then 'existing'
                    else 'conflict' end;
    else state := 'conflict';
    end if;

    if apply_changes and state='conflict' then
      raise exception 'Schedule conflict on %. No meetings were added.',entry.local_day;
    elsif apply_changes and state='new' then
      confirmed_id := (public.team_attendance_manage('create',jsonb_build_object(
        'title',entry.title,'meeting_type','other','requirement','optional',
        'starts_at',entry.starts,'ends_at',entry.ends,
        'areas','[]'::jsonb,'selected_students','[]'::jsonb
      ))->>'id')::uuid;
      if confirmed_id is null then raise exception 'Meeting creation did not return an ID'; end if;
      if entry.phase is not null then
        perform public.team_attendance_set_season_plan_meeting(confirmed_id,entry.phase);
      end if;
      state := 'created';
    end if;

    preview := preview || jsonb_build_array(jsonb_build_object(
      'date',entry.local_day,'title',entry.title,'start',entry.starts,
      'end',entry.ends,'shift_managed',entry.phase is not null,'state',state));
  end loop;
  return preview;
end
$$;
revoke all on function team_attendance_private.import_2027_build_schedule(boolean) from public,anon,authenticated;
grant execute on function team_attendance_private.import_2027_build_schedule(boolean) to authenticated;

create function public.team_attendance_import_2027_build_schedule(apply_changes boolean default false)
returns jsonb language sql security invoker set search_path='' as $$
  select team_attendance_private.import_2027_build_schedule(apply_changes)
$$;
revoke all on function public.team_attendance_import_2027_build_schedule(boolean) from public,anon,authenticated;
grant execute on function public.team_attendance_import_2027_build_schedule(boolean) to authenticated;

commit;
