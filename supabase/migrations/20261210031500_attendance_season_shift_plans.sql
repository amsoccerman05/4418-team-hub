-- Opt-in, occurrence-specific shift plans. No backfill and no change to existing
-- roster requirements when installing this migration.
begin;

create table team_attendance_private.season_plan_meetings (
  meeting_id uuid primary key references public.team_meetings(id) on delete cascade,
  phase text not null check (phase in ('build', 'competition'))
);
alter table team_attendance_private.season_plan_meetings enable row level security;
revoke all on team_attendance_private.season_plan_meetings from public, anon, authenticated;
alter table public.team_attendance_shift_declarations add column season_session_ids uuid[],
  add column season_planned_minutes integer;
grant insert (season_session_ids) on public.team_attendance_shift_declarations to authenticated;

-- Explicit opt-in only for otherwise optional regular meetings. Separately
-- assigned meetings cannot be enrolled in plan-managed attendance.
create function public.team_attendance_set_season_plan_meeting(meeting_id uuid, phase text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare m public.team_meetings; mid alias for $1; proposed alias for $2;
begin
  if not team_attendance_private.manager() or auth.uid() is null then
    raise exception 'Attendance leadership required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(4418,10);
  if not team_attendance_private.manager() then
    raise exception 'Attendance leadership required' using errcode='42501';
  end if;
  select x.* into m from public.team_meetings x where x.id=mid for update;
  if not found or m.meeting_type<>'other' or m.requirement<>'optional'
    or m.status<>'draft' or m.starts_at<=clock_timestamp()+interval '30 minutes'
    or extract(isodow from m.starts_at at time zone 'America/Denver')=7 then
    raise exception 'Only future optional regular meetings Monday through Saturday can use shift plans';
  end if;
  if exists(select 1 from public.team_attendance_shift_declarations d
    where d.status='approved' and mid=any(d.season_session_ids)) then
    raise exception 'This meeting already has approved plans; resolve those before changing its plan setup';
  end if;
  if proposed is null then
    delete from team_attendance_private.season_plan_meetings x where x.meeting_id=mid;
  elsif proposed in ('build','competition') then
    insert into team_attendance_private.season_plan_meetings values(mid,proposed)
      on conflict on constraint season_plan_meetings_pkey do update set phase=excluded.phase;
  else raise exception 'Choose build season or competition season';
  end if;
  return jsonb_build_object('updated',true);
end $$;
revoke all on function public.team_attendance_set_season_plan_meeting(uuid,text) from public,anon,authenticated;
grant execute on function public.team_attendance_set_season_plan_meeting(uuid,text) to authenticated;

create function team_attendance_private.prevent_plan_meeting_reclassification()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (old.starts_at,old.ends_at,old.requirement,old.meeting_type)
    is distinct from (new.starts_at,new.ends_at,new.requirement,new.meeting_type)
    and exists(select 1 from team_attendance_private.season_plan_meetings x where x.meeting_id=old.id) then
    raise exception 'Remove this meeting from shift plans before changing its times or audience';
  end if;
  return new;
end $$;
revoke all on function team_attendance_private.prevent_plan_meeting_reclassification() from public,anon,authenticated;
create trigger season_plan_meeting_guard before update of starts_at,ends_at,requirement,meeting_type
on public.team_meetings for each row execute function team_attendance_private.prevent_plan_meeting_reclassification();

-- Return meeting metadata only, using the same meeting-roster visibility as
-- Attendance. Never expose rosters, other plans, or meeting code material.
create function public.team_attendance_season_plan_sessions(week date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare staff boolean := team_attendance_private.manager(); monday alias for $1;
begin
  if auth.uid() is null or not (staff or team_attendance_private.participant()) then
    raise exception 'Attendance access required' using errcode='42501';
  end if;
  if monday is null or not isfinite(monday) or extract(isodow from monday)<>1
    or monday not between date_trunc('week',now() at time zone 'America/Denver')::date
      and (now() at time zone 'America/Denver')::date+366 then
    raise exception 'Choose a Monday within the next year';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'starts_at',m.starts_at,
    'ends_at',m.ends_at,'phase',x.phase) order by m.starts_at,m.id)
    from public.team_meetings m left join team_attendance_private.season_plan_meetings x on x.meeting_id=m.id
    where m.starts_at>=monday::timestamp at time zone 'America/Denver'
      and m.starts_at<(monday+7)::timestamp at time zone 'America/Denver'
      and (m.meeting_type='other' and m.requirement='optional')
      and extract(isodow from m.starts_at at time zone 'America/Denver')<>7
      and m.status='draft' and m.starts_at>now()+interval '30 minutes'
      and ((x.meeting_id is not null and exists(select 1 from public.team_meeting_members mm
          where mm.meeting_id=m.id and mm.student_id=auth.uid())) or staff)), '[]'::jsonb);
end $$;
revoke all on function public.team_attendance_season_plan_sessions(date) from public,anon,authenticated;
grant execute on function public.team_attendance_season_plan_sessions(date) to authenticated;

-- Lock in the same order as Attendance RPCs, before locking any plan rows.
create function team_attendance_private.lock_season_plans() returns trigger
language plpgsql set search_path='' as $$
begin perform pg_advisory_xact_lock(4418,10); return null; end $$;
revoke all on function team_attendance_private.lock_season_plans() from public,anon,authenticated;
create trigger season_plan_lock before insert or update on public.team_attendance_shift_declarations
for each statement execute function team_attendance_private.lock_season_plans();

create function team_attendance_private.apply_season_plan() returns trigger
language plpgsql security definer set search_path='' as $$
declare m record; previous_ids uuid[]; available uuid[]:='{}'; changed boolean;
  ok_count integer; planned interval:=interval '0'; offered interval:=interval '0';
  covered timestamptz:='-infinity'; offered_end timestamptz:='-infinity';
  minimum_ interval; has_saturday boolean:=false;
begin
  if new.season_session_ids is null then return new; end if;
  if tg_op='UPDATE' and new.status<>'approved' then return new; end if;
  if cardinality(new.season_session_ids) not between 1 and 32
    or array_position(new.season_session_ids,null) is not null
    or cardinality(new.season_session_ids)<>(select count(distinct s.id) from unnest(new.season_session_ids) s(id)) then
    raise exception 'Choose distinct scheduled meetings';
  end if;
  if not team_attendance_private.is_participant(new.student_id) or auth.uid() is null then
    raise exception 'Active student participation required' using errcode='42501';
  end if;
  if tg_op='UPDATE' and (not team_attendance_private.manager() or new.student_id=auth.uid()) then
    raise exception 'Independent leadership approval required' using errcode='42501';
  end if;
  select d.season_session_ids into previous_ids from public.team_attendance_shift_declarations d
    where d.student_id=new.student_id and d.effective_week=new.effective_week and d.status='approved'
      and d.id<>new.id and d.season_session_ids is not null order by d.reviewed_at desc,d.id desc limit 1;
  minimum_:=case when new.commitment='full_time' then interval '16 hours' else interval '10 hours' end;
  for m in select t.id,t.status,t.starts_at,t.ends_at,
      extract(isodow from t.starts_at at time zone 'America/Denver')=6 as saturday,
      t.id=any(new.season_session_ids) as chosen, coalesce(t.id=any(previous_ids),false) as previously_chosen
    from team_attendance_private.season_plan_meetings x join public.team_meetings t on t.id=x.meeting_id
      join public.team_meeting_members mm on mm.meeting_id=t.id and mm.student_id=new.student_id
    where t.starts_at>=new.effective_week::timestamp at time zone 'America/Denver'
      and t.starts_at<(new.effective_week+7)::timestamp at time zone 'America/Denver'
      and t.meeting_type='other' and t.requirement='optional'
    order by t.starts_at,t.id for update of t
  loop
    -- Meetings that have already opened or entered the check-in window keep
    -- their original obligations. Never partly approve a new weekly plan.
    if m.status<>'draft' or m.starts_at<=clock_timestamp()+interval '30 minutes' then
      raise exception 'This planning week has begun. Ask leadership about a schedule change.';
    end if;
    available:=array_append(available,m.id);
    offered:=offered+greatest(interval '0',m.ends_at-greatest(m.starts_at,offered_end));
    offered_end:=greatest(offered_end,m.ends_at);
    if m.saturday then
      has_saturday:=true;
      if not m.chosen then raise exception 'Include each scheduled Saturday meeting'; end if;
    end if;
    if m.chosen then
      planned:=planned+greatest(interval '0',m.ends_at-greatest(m.starts_at,covered));
      covered:=greatest(covered,m.ends_at);
    end if;
    if tg_op='UPDATE' and m.chosen<>m.previously_chosen then
      update public.team_attendance a set review_status=case when m.chosen then 'none' else 'not_required' end,
        version=a.version+1 where a.meeting_id=m.id and a.student_id=new.student_id
        and a.physical_status='pending' and a.checked_in_at is null and a.left_at is null
        and a.notice_at is null and a.reviewed_at is null and a.review_status=
          case when m.previously_chosen then 'none' else 'not_required' end
        and not exists(select 1 from public.team_attendance_strikes s where s.attendance_id=a.id);
      get diagnostics ok_count=row_count;
      if ok_count<>1 then raise exception 'Attendance already exists for a changed meeting; review it separately'; end if;
      update public.team_meeting_members mm set required=m.chosen where mm.meeting_id=m.id
        and mm.student_id=new.student_id and mm.required=m.previously_chosen;
      get diagnostics ok_count=row_count;
      if ok_count<>1 then raise exception 'A meeting has an independent roster assignment; review it separately'; end if;
    end if;
  end loop;
  if not new.season_session_ids <@ available then raise exception 'Some meetings are not available in this planning week'; end if;
  if has_saturday and offered>=minimum_ and planned<minimum_ then
    raise exception 'Choose enough meetings to reach your weekly target';
  end if;
  if tg_op='INSERT' then
    new.season_planned_minutes:=floor(extract(epoch from planned)/60)::integer;
  end if;
  return new;
end $$;
revoke all on function team_attendance_private.apply_season_plan() from public,anon,authenticated;
create trigger season_plan_validate_insert before insert on public.team_attendance_shift_declarations
for each row execute function team_attendance_private.apply_season_plan();
create trigger season_plan_apply_update after update of status on public.team_attendance_shift_declarations
for each row execute function team_attendance_private.apply_season_plan();

commit;
