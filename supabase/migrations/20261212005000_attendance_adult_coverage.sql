-- Independent planning data, never used by attendance or student commitments.
begin;
create table team_attendance_private.mentor_coverage (
  meeting_id uuid not null references public.team_meetings(id) on delete cascade,
  mentor_id uuid not null references public.profiles(id) on delete cascade,
  availability text not null check (availability in ('confirmed','tentative','unavailable')),
  primary key(meeting_id, mentor_id)
);
create table team_attendance_private.parent_coverage (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.team_meetings(id) on delete cascade,
  volunteer_name text not null check (char_length(trim(volunteer_name)) between 1 and 80),
  availability text not null check (availability in ('confirmed','tentative'))
);
create unique index parent_coverage_meeting_name on team_attendance_private.parent_coverage(meeting_id, lower(volunteer_name));
alter table team_attendance_private.mentor_coverage enable row level security;
alter table team_attendance_private.parent_coverage enable row level security;
revoke all on team_attendance_private.mentor_coverage, team_attendance_private.parent_coverage from public, anon, authenticated;

create function public.team_attendance_adult_coverage(meeting uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if team_attendance_private.role() is distinct from 'mentor' then
    raise exception 'Only active mentors may view coverage' using errcode='42501';
  end if;
  if not exists(select 1 from public.team_meetings m where m.id=meeting) then
    raise exception 'Meeting not found' using errcode='P0002';
  end if;
  return jsonb_build_object(
    'mentors', coalesce((
      select jsonb_agg(jsonb_build_object('name',p.display_name,'mine',p.id=auth.uid(),'availability',c.availability)
        order by lower(p.display_name), p.id)
      from team_attendance_private.mentor_coverage c
      join public.profiles p on p.id=c.mentor_id and p.active and p.role::text='mentor'
      where c.meeting_id=meeting
    ), '[]'::jsonb),
    'parents', coalesce((
      select jsonb_agg(jsonb_build_object('id',c.id,'name',c.volunteer_name,'availability',c.availability)
        order by lower(c.volunteer_name), c.id)
      from team_attendance_private.parent_coverage c where c.meeting_id=meeting
    ), '[]'::jsonb)
  );
end $$;

create function public.team_attendance_set_mentor_coverage(meeting uuid, new_availability text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if team_attendance_private.role() is distinct from 'mentor' then
    raise exception 'Only active mentors may change coverage' using errcode='42501';
  end if;
  if not exists(select 1 from public.team_meetings m where m.id=meeting and m.ends_at>statement_timestamp() and m.status not in ('closed','finalized')) then
    raise exception 'This meeting is no longer open for coverage changes' using errcode='22023';
  end if;
  if new_availability is null then
    delete from team_attendance_private.mentor_coverage where meeting_id=meeting and mentor_id=auth.uid();
  else
    insert into team_attendance_private.mentor_coverage(meeting_id,mentor_id,availability)
    values (meeting, auth.uid(), new_availability)
    on conflict (meeting_id,mentor_id) do update set availability=excluded.availability;
  end if;
end $$;

create function public.team_attendance_set_parent_coverage(meeting uuid, entry uuid, volunteer text, new_availability text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if team_attendance_private.role() is distinct from 'mentor' then
    raise exception 'Only active mentors may change coverage' using errcode='42501';
  end if;
  if not exists(select 1 from public.team_meetings m where m.id=meeting and m.ends_at>statement_timestamp() and m.status not in ('closed','finalized')) then
    raise exception 'This meeting is no longer open for coverage changes' using errcode='22023';
  end if;
  if entry is null then
    insert into team_attendance_private.parent_coverage(meeting_id,volunteer_name,availability)
      values (meeting,trim(volunteer),new_availability);
  elsif volunteer is null and new_availability is null then
    delete from team_attendance_private.parent_coverage where id=entry and meeting_id=meeting;
    if not found then raise exception 'Volunteer entry not found for this meeting' using errcode='P0002'; end if;
  else
    update team_attendance_private.parent_coverage set volunteer_name=trim(volunteer), availability=new_availability
      where id=entry and meeting_id=meeting;
    if not found then raise exception 'Volunteer entry not found for this meeting' using errcode='P0002'; end if;
  end if;
end $$;

revoke all on function public.team_attendance_adult_coverage(uuid), public.team_attendance_set_mentor_coverage(uuid,text),
  public.team_attendance_set_parent_coverage(uuid,uuid,text,text) from public, anon, authenticated;
grant execute on function public.team_attendance_adult_coverage(uuid), public.team_attendance_set_mentor_coverage(uuid,text),
  public.team_attendance_set_parent_coverage(uuid,uuid,text,text) to authenticated;
commit;
