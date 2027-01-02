begin;
-- Only intentionally published meeting occurrences. No rosters or student data.
create table families_private.meeting_publication (
 meeting_id uuid primary key references public.team_meetings(id) on delete cascade,
 public_id text not null unique default ('meeting-' || gen_random_uuid()::text),
 label text not null check (label in ('Team meeting','Offseason meeting','Preseason meeting','Build season meeting','Competition season meeting','Team kickoff','Kickoff planning meeting')),
 published boolean not null default true,
 revision integer not null default 1,
 check (public_id ~ '^[a-z0-9-]{1,80}$')
);
alter table families_private.meeting_publication enable row level security;
revoke all on families_private.meeting_publication from public, anon, authenticated, service_role;

-- Backfill ONLY the 57 occurrences already publicly listed and verified.
-- Match actual existing schedule timestamps and known generic titles, not arbitrary internal events.
do $$
declare n integer;
begin
 with expected(day,t0,t1,public_id,label) as (
  values
  ('2027-01-09'::date,'2027-01-09T09:00:00-07:00'::timestamptz,'2027-01-09T16:00:00-07:00'::timestamptz,'kickoff-2027','Team kickoff'),
  ('2027-01-10'::date,'2027-01-10T09:00:00-07:00'::timestamptz,'2027-01-10T16:00:00-07:00'::timestamptz,'build-2027-01-10','Kickoff planning meeting'),
  ('2027-01-11'::date,'2027-01-11T17:30:00-07:00'::timestamptz,'2027-01-11T21:00:00-07:00'::timestamptz,'build-2027-01-11','Build season meeting'),
  ('2027-01-12'::date,'2027-01-12T17:30:00-07:00'::timestamptz,'2027-01-12T21:00:00-07:00'::timestamptz,'build-2027-01-12','Build season meeting'),
  ('2027-01-14'::date,'2027-01-14T17:30:00-07:00'::timestamptz,'2027-01-14T21:00:00-07:00'::timestamptz,'build-2027-01-14','Build season meeting'),
  ('2027-01-15'::date,'2027-01-15T17:30:00-07:00'::timestamptz,'2027-01-15T21:00:00-07:00'::timestamptz,'build-2027-01-15','Build season meeting'),
  ('2027-01-16'::date,'2027-01-16T09:00:00-07:00'::timestamptz,'2027-01-16T16:00:00-07:00'::timestamptz,'build-2027-01-16','Build season meeting'),
  ('2027-01-19'::date,'2027-01-19T17:30:00-07:00'::timestamptz,'2027-01-19T21:00:00-07:00'::timestamptz,'build-2027-01-19','Build season meeting'),
  ('2027-01-21'::date,'2027-01-21T17:30:00-07:00'::timestamptz,'2027-01-21T21:00:00-07:00'::timestamptz,'build-2027-01-21','Build season meeting'),
  ('2027-01-22'::date,'2027-01-22T17:30:00-07:00'::timestamptz,'2027-01-22T21:00:00-07:00'::timestamptz,'build-2027-01-22','Build season meeting'),
  ('2027-01-23'::date,'2027-01-23T09:00:00-07:00'::timestamptz,'2027-01-23T16:00:00-07:00'::timestamptz,'build-2027-01-23','Build season meeting'),
  ('2027-01-25'::date,'2027-01-25T17:30:00-07:00'::timestamptz,'2027-01-25T21:00:00-07:00'::timestamptz,'build-2027-01-25','Build season meeting'),
  ('2027-01-26'::date,'2027-01-26T17:30:00-07:00'::timestamptz,'2027-01-26T21:00:00-07:00'::timestamptz,'build-2027-01-26','Build season meeting'),
  ('2027-01-28'::date,'2027-01-28T17:30:00-07:00'::timestamptz,'2027-01-28T21:00:00-07:00'::timestamptz,'build-2027-01-28','Build season meeting'),
  ('2027-01-29'::date,'2027-01-29T17:30:00-07:00'::timestamptz,'2027-01-29T21:00:00-07:00'::timestamptz,'build-2027-01-29','Build season meeting'),
  ('2027-01-30'::date,'2027-01-30T09:00:00-07:00'::timestamptz,'2027-01-30T16:00:00-07:00'::timestamptz,'build-2027-01-30','Build season meeting'),
  ('2027-02-01'::date,'2027-02-01T17:30:00-07:00'::timestamptz,'2027-02-01T21:00:00-07:00'::timestamptz,'build-2027-02-01','Build season meeting'),
  ('2027-02-02'::date,'2027-02-02T17:30:00-07:00'::timestamptz,'2027-02-02T21:00:00-07:00'::timestamptz,'build-2027-02-02','Build season meeting'),
  ('2027-02-04'::date,'2027-02-04T17:30:00-07:00'::timestamptz,'2027-02-04T21:00:00-07:00'::timestamptz,'build-2027-02-04','Build season meeting'),
  ('2027-02-05'::date,'2027-02-05T17:30:00-07:00'::timestamptz,'2027-02-05T21:00:00-07:00'::timestamptz,'build-2027-02-05','Build season meeting'),
  ('2027-02-06'::date,'2027-02-06T09:00:00-07:00'::timestamptz,'2027-02-06T16:00:00-07:00'::timestamptz,'build-2027-02-06','Build season meeting'),
  ('2027-02-08'::date,'2027-02-08T17:30:00-07:00'::timestamptz,'2027-02-08T21:00:00-07:00'::timestamptz,'build-2027-02-08','Build season meeting'),
  ('2027-02-09'::date,'2027-02-09T17:30:00-07:00'::timestamptz,'2027-02-09T21:00:00-07:00'::timestamptz,'build-2027-02-09','Build season meeting'),
  ('2027-02-11'::date,'2027-02-11T17:30:00-07:00'::timestamptz,'2027-02-11T21:00:00-07:00'::timestamptz,'build-2027-02-11','Build season meeting'),
  ('2027-02-12'::date,'2027-02-12T17:30:00-07:00'::timestamptz,'2027-02-12T21:00:00-07:00'::timestamptz,'build-2027-02-12','Build season meeting'),
  ('2027-02-13'::date,'2027-02-13T09:00:00-07:00'::timestamptz,'2027-02-13T16:00:00-07:00'::timestamptz,'build-2027-02-13','Build season meeting'),
  ('2027-02-16'::date,'2027-02-16T17:30:00-07:00'::timestamptz,'2027-02-16T21:00:00-07:00'::timestamptz,'build-2027-02-16','Build season meeting'),
  ('2027-02-18'::date,'2027-02-18T17:30:00-07:00'::timestamptz,'2027-02-18T21:00:00-07:00'::timestamptz,'build-2027-02-18','Build season meeting'),
  ('2027-02-19'::date,'2027-02-19T17:30:00-07:00'::timestamptz,'2027-02-19T21:00:00-07:00'::timestamptz,'build-2027-02-19','Build season meeting'),
  ('2027-02-20'::date,'2027-02-20T09:00:00-07:00'::timestamptz,'2027-02-20T16:00:00-07:00'::timestamptz,'build-2027-02-20','Build season meeting'),
  ('2027-02-22'::date,'2027-02-22T17:30:00-07:00'::timestamptz,'2027-02-22T21:00:00-07:00'::timestamptz,'build-2027-02-22','Build season meeting'),
  ('2027-02-23'::date,'2027-02-23T17:30:00-07:00'::timestamptz,'2027-02-23T21:00:00-07:00'::timestamptz,'build-2027-02-23','Build season meeting'),
  ('2027-02-25'::date,'2027-02-25T17:30:00-07:00'::timestamptz,'2027-02-25T21:00:00-07:00'::timestamptz,'build-2027-02-25','Build season meeting'),
  ('2027-02-26'::date,'2027-02-26T17:30:00-07:00'::timestamptz,'2027-02-26T21:00:00-07:00'::timestamptz,'build-2027-02-26','Build season meeting'),
  ('2027-02-27'::date,'2027-02-27T09:00:00-07:00'::timestamptz,'2027-02-27T16:00:00-07:00'::timestamptz,'build-2027-02-27','Build season meeting'),
  ('2027-03-01'::date,'2027-03-01T17:30:00-07:00'::timestamptz,'2027-03-01T21:00:00-07:00'::timestamptz,'build-2027-03-01','Build season meeting'),
  ('2027-03-02'::date,'2027-03-02T17:30:00-07:00'::timestamptz,'2027-03-02T21:00:00-07:00'::timestamptz,'build-2027-03-02','Build season meeting'),
  ('2027-03-04'::date,'2027-03-04T17:30:00-07:00'::timestamptz,'2027-03-04T21:00:00-07:00'::timestamptz,'build-2027-03-04','Build season meeting'),
  ('2027-03-05'::date,'2027-03-05T17:30:00-07:00'::timestamptz,'2027-03-05T21:00:00-07:00'::timestamptz,'build-2027-03-05','Build season meeting'),
  ('2027-03-06'::date,'2027-03-06T09:00:00-07:00'::timestamptz,'2027-03-06T16:00:00-07:00'::timestamptz,'build-2027-03-06','Build season meeting'),
  ('2027-03-08'::date,'2027-03-08T17:30:00-07:00'::timestamptz,'2027-03-08T21:00:00-07:00'::timestamptz,'build-2027-03-08','Build season meeting'),
  ('2027-03-09'::date,'2027-03-09T17:30:00-07:00'::timestamptz,'2027-03-09T21:00:00-07:00'::timestamptz,'build-2027-03-09','Build season meeting'),
  ('2027-03-11'::date,'2027-03-11T17:30:00-07:00'::timestamptz,'2027-03-11T21:00:00-07:00'::timestamptz,'build-2027-03-11','Build season meeting'),
  ('2027-03-12'::date,'2027-03-12T17:30:00-07:00'::timestamptz,'2027-03-12T21:00:00-07:00'::timestamptz,'build-2027-03-12','Build season meeting'),
  ('2027-03-13'::date,'2027-03-13T09:00:00-07:00'::timestamptz,'2027-03-13T16:00:00-07:00'::timestamptz,'build-2027-03-13','Build season meeting'),
  ('2027-03-22'::date,'2027-03-22T17:30:00-06:00'::timestamptz,'2027-03-22T21:00:00-06:00'::timestamptz,'build-2027-03-22','Build season meeting'),
  ('2027-03-23'::date,'2027-03-23T17:30:00-06:00'::timestamptz,'2027-03-23T21:00:00-06:00'::timestamptz,'build-2027-03-23','Build season meeting'),
  ('2027-03-25'::date,'2027-03-25T17:30:00-06:00'::timestamptz,'2027-03-25T21:00:00-06:00'::timestamptz,'build-2027-03-25','Build season meeting'),
  ('2027-03-26'::date,'2027-03-26T17:30:00-06:00'::timestamptz,'2027-03-26T21:00:00-06:00'::timestamptz,'build-2027-03-26','Build season meeting'),
  ('2027-03-27'::date,'2027-03-27T09:00:00-06:00'::timestamptz,'2027-03-27T16:00:00-06:00'::timestamptz,'build-2027-03-27','Build season meeting'),
  ('2027-03-29'::date,'2027-03-29T17:30:00-06:00'::timestamptz,'2027-03-29T21:00:00-06:00'::timestamptz,'build-2027-03-29','Build season meeting'),
  ('2027-03-30'::date,'2027-03-30T17:30:00-06:00'::timestamptz,'2027-03-30T21:00:00-06:00'::timestamptz,'build-2027-03-30','Build season meeting'),
  ('2027-04-01'::date,'2027-04-01T17:30:00-06:00'::timestamptz,'2027-04-01T21:00:00-06:00'::timestamptz,'build-2027-04-01','Build season meeting'),
  ('2027-04-02'::date,'2027-04-02T17:30:00-06:00'::timestamptz,'2027-04-02T21:00:00-06:00'::timestamptz,'build-2027-04-02','Build season meeting'),
  ('2027-04-03'::date,'2027-04-03T09:00:00-06:00'::timestamptz,'2027-04-03T16:00:00-06:00'::timestamptz,'build-2027-04-03','Build season meeting'),
  ('2027-04-05'::date,'2027-04-05T17:30:00-06:00'::timestamptz,'2027-04-05T21:00:00-06:00'::timestamptz,'build-2027-04-05','Build season meeting'),
  ('2027-04-06'::date,'2027-04-06T17:30:00-06:00'::timestamptz,'2027-04-06T21:00:00-06:00'::timestamptz,'build-2027-04-06','Build season meeting')
 )
 insert into families_private.meeting_publication(meeting_id,public_id,label)
 select m.id,e.public_id,e.label from expected e
 join public.team_meetings m on m.starts_at=e.t0 and m.ends_at=e.t1
  and m.meeting_type='other'
  and (m.title=e.label or (e.label='Team kickoff' and m.title='Kickoff'));
 get diagnostics n=row_count;
 -- Allow a clean test install but fail closed on partial or ambiguous backfill.
 if n not in (0,57) then raise exception 'Public schedule needs review (% of 57 linked)',n; end if;
end $$;

-- Public intentionally sanitized projection, consistent with Families copy RPC.
-- Private titles, codes, roster, names, locations and IDs are never returned.
create function public.families_read_schedule() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'id',p.public_id,'type',case when p.label='Team kickoff' then 'milestone' else 'meeting' end,
   'title',p.label,'start',m.starts_at,'end',m.ends_at,
   'optional',m.requirement='optional' and not exists (
      select 1 from team_attendance_private.season_plan_meetings s where s.meeting_id=m.id),
   'required',m.requirement='active',
   'version',m.version+p.revision
 ) order by m.starts_at,p.public_id),'[]'::jsonb)
 from families_private.meeting_publication p join public.team_meetings m on m.id=p.meeting_id
 where p.published
$$;
revoke all on function public.families_read_schedule() from public,anon,authenticated;
grant execute on function public.families_read_schedule() to anon,authenticated;

-- A new internal meeting stays private until attendance management selects a generic public label.
create function public.families_meeting_publication(mid uuid, new_label text default null, apply_change boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p families_private.meeting_publication; m public.team_meetings;
begin
 if auth.uid() is null or not team_attendance_private.manager() then
   raise exception 'Attendance leadership required' using errcode='42501';
 end if;
 select x.* into m from public.team_meetings x where x.id=mid for update;
 if not found then raise exception 'Meeting not found'; end if;
 if not team_attendance_private.manager() then raise exception 'Attendance leadership required' using errcode='42501'; end if;
 if apply_change then
   if m.starts_at<=clock_timestamp() then raise exception 'Only future meetings can change publication'; end if;
   if new_label is null then
     update families_private.meeting_publication set published=false, revision=revision+1 where meeting_id=mid and published;
   else
     insert into families_private.meeting_publication(meeting_id,label) values(mid,new_label)
       on conflict(meeting_id) do update set label=excluded.label,published=true,revision=meeting_publication.revision+1
       where meeting_publication.label is distinct from excluded.label or not meeting_publication.published;
   end if;
 end if;
 select x.* into p from families_private.meeting_publication x where x.meeting_id=mid;
 return jsonb_build_object('published',coalesce(p.published,false),'label',p.label);
end $$;
revoke all on function public.families_meeting_publication(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.families_meeting_publication(uuid,text,boolean) to authenticated;
commit;
