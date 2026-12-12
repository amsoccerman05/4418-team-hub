-- Start the initial 2027 declaration on Kickoff Saturday without using that
-- shortened week for its recurring pattern. Existing records stay unchanged.
begin;

select pg_advisory_xact_lock(4418,10);
do $$ begin
  if (select md5(prosrc) from pg_proc where oid=to_regprocedure('team_attendance_private.apply_season_plan()'))
    is distinct from '9cc1afd0172b7c8520898f3268163f09'
    or (select md5(prosrc) from pg_proc where oid=to_regprocedure('team_attendance_private.season_plan_expected(uuid,timestamptz,uuid)'))
    is distinct from '4c60d64888e2a6956b2ed1535f46ebb9' then
    raise exception 'The installed season plan functions differ from the reviewed base';
  end if;
end $$;

alter table public.team_attendance_shift_declarations
  add column kickoff_start date check (
    kickoff_start is null or (kickoff_start = date '2027-01-09' and effective_week = date '2027-01-11')
  );

create function team_attendance_private.shift_kickoff_start() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.effective_week = date '2027-01-11'
    and (statement_timestamp() at time zone 'America/Denver')::date < date '2027-01-11' then
    new.kickoff_start := date '2027-01-09';
  end if;
  return new;
end $$;
revoke all on function team_attendance_private.shift_kickoff_start() from public,anon,authenticated;
create trigger shift_kickoff_start before insert on public.team_attendance_shift_declarations
for each row execute function team_attendance_private.shift_kickoff_start();

-- Approval is distinct from managing meetings. PM/PTM are active positions,
-- not account-role labels; existing participant rules still allow Admin Leads
-- to submit for themselves. No reviewer may approve their own declaration.
create function team_attendance_private.shift_schedule_reviewer() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(team_attendance_private.role() = 'mentor'
    or public.team_has_any_position(array['program_manager','product_technical_manager']), false)
$$;
revoke all on function team_attendance_private.shift_schedule_reviewer() from public,anon,authenticated;
grant execute on function team_attendance_private.shift_schedule_reviewer() to authenticated;

create function public.team_attendance_can_review_shifts() returns boolean
language sql stable security invoker set search_path='' as $$
  select team_attendance_private.shift_schedule_reviewer()
$$;
revoke all on function public.team_attendance_can_review_shifts() from public,anon,authenticated;
grant execute on function public.team_attendance_can_review_shifts() to authenticated;

alter policy attendance_shift_read on public.team_attendance_shift_declarations
using (
   (select team_attendance_private.manager())
   or (select team_attendance_private.shift_schedule_reviewer())
   or (student_id = (select auth.uid()) and (select team_attendance_private.participant()))
);
alter policy attendance_shift_review on public.team_attendance_shift_declarations
using (
  student_id <> (select auth.uid()) and (select team_attendance_private.shift_schedule_reviewer()) and status = 'pending'
)
with check (
  student_id <> (select auth.uid()) and (select team_attendance_private.shift_schedule_reviewer())
  and status in ('approved','changes_requested') and reviewed_by = (select auth.uid())
);

create or replace function team_attendance_private.season_plan_expected(subject uuid, starts timestamptz, omit uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
  select extract(isodow from starts at time zone 'America/Denver')::smallint=any(d.season_weekdays)
  from public.team_attendance_shift_declarations d
  where d.student_id=subject and d.status='approved' and d.season_weekdays is not null
    and (omit is null or d.id<>omit)
    and coalesce(d.kickoff_start,d.effective_week) <= (starts at time zone 'America/Denver')::date
    and extract(year from d.effective_week+3)=extract(year from starts at time zone 'America/Denver')
  order by d.effective_week desc,d.reviewed_at desc,d.id desc limit 1
$$;
create or replace function team_attendance_private.apply_season_plan() returns trigger
language plpgsql security definer set search_path='' as $$
declare m record; available uuid[]:='{}'; weekdays smallint[]:='{6}'; planned interval:=interval '0'; offered interval:=interval '0';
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
  if tg_op='UPDATE' and (not team_attendance_private.shift_schedule_reviewer() or new.student_id=auth.uid()) then
    raise exception 'Independent leadership approval required' using errcode='42501';
  end if;
  minimum_:=case when new.commitment='full_time' then interval '16 hours' else interval '10 hours' end;
  for m in select t.id,t.status,t.starts_at,t.ends_at,
      extract(isodow from t.starts_at at time zone 'America/Denver')=6 as saturday,
      t.id=any(new.season_session_ids) as chosen, extract(isodow from t.starts_at at time zone 'America/Denver')::smallint as day
    from team_attendance_private.season_plan_meetings x join public.team_meetings t on t.id=x.meeting_id
      join public.team_meeting_members mm on mm.meeting_id=t.id and mm.student_id=new.student_id
    where t.starts_at>=coalesce(new.kickoff_start,new.effective_week)::timestamp at time zone 'America/Denver'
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
      if not m.day=any(weekdays) then weekdays:=array_append(weekdays,m.day); end if;
      planned:=planned+greatest(interval '0',m.ends_at-greatest(m.starts_at,covered));
      covered:=greatest(covered,m.ends_at);
    end if;
  end loop;
  if not new.season_session_ids <@ available then raise exception 'Some meetings are not available in this planning week'; end if;
  if has_saturday and offered>=minimum_ and planned<minimum_ then
    raise exception 'Choose enough meetings to reach your weekly target';
  end if;
  if tg_op='INSERT' then
    new.season_planned_minutes:=floor(extract(epoch from planned)/60)::integer;
    new.season_weekdays:=(select array_agg(v order by v) from unnest(weekdays) v);
    if exists(select 1 from public.team_meetings t join team_attendance_private.season_plan_meetings c on c.meeting_id=t.id
      where t.id=any(available) and extract(isodow from t.starts_at at time zone 'America/Denver')::smallint=any(weekdays)
      and not t.id=any(new.season_session_ids)) then
      raise exception 'Choose the whole weekday, not individual meetings on the same day';
    end if;
  else
    for m in select t.id,t.starts_at,
        coalesce(team_attendance_private.season_plan_expected(new.student_id,t.starts_at,new.id),false) as old_required,
        extract(isodow from t.starts_at at time zone 'America/Denver')::smallint=any(new.season_weekdays) as new_required
      from team_attendance_private.season_plan_meetings c join public.team_meetings t on t.id=c.meeting_id
      join public.team_meeting_members mm on mm.meeting_id=t.id and mm.student_id=new.student_id
      where t.status='draft' and t.starts_at>clock_timestamp()+interval '30 minutes' and t.requirement='optional' and t.meeting_type='other'
        and (t.starts_at at time zone 'America/Denver')::date>=coalesce(new.kickoff_start,new.effective_week)
        and extract(year from t.starts_at at time zone 'America/Denver')=extract(year from new.effective_week+3)
        and not exists(select 1 from public.team_attendance_shift_declarations d
          where d.student_id=new.student_id and d.status='approved' and d.season_weekdays is not null
            and d.effective_week>new.effective_week and coalesce(d.kickoff_start,d.effective_week)<=(t.starts_at at time zone 'America/Denver')::date)
      order by t.starts_at,t.id for update of t
    loop
      perform team_attendance_private.set_season_plan_requirement(m.id,new.student_id,m.old_required,m.new_required);
    end loop;
  end if;
  return new;
end $$;

commit;
