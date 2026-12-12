-- Add decision context to the read-only weekly attendance report.
begin;

create or replace function public.team_attendance_weekly_shift_hours(week date, team_view boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  requested alias for $1; team alias for $2;
  actor uuid := auth.uid();
  local_today date := (statement_timestamp() at time zone 'America/Denver')::date;
  clock_now timestamptz := statement_timestamp();
  monday timestamptz;
  next_monday timestamptz;
begin
  if actor is null or (case when coalesce(team,false) then not (
      coalesce(team_attendance_private.role() in ('mentor','admin_lead','admin'),false)
      and team_attendance_private.reader()
    ) else not team_attendance_private.participant() end) then
    raise exception 'Attendance access required' using errcode='42501';
  end if;
  if requested is null or not isfinite(requested) or extract(isodow from requested)<>1
      or requested < local_today-371 or requested > local_today then
    raise exception 'Choose a Monday in the last year';
  end if;
  monday := requested::timestamp at time zone 'America/Denver';
  next_monday := (requested+7)::timestamp at time zone 'America/Denver';

  return coalesce((
    with approved as (
      select distinct on (d.student_id) d.student_id, d.commitment, d.season_weekdays,
        coalesce(d.kickoff_start,d.effective_week) as starts_on,
        case when d.commitment='full_time' then 960 else 600 end as target_minutes
      from public.team_attendance_shift_declarations d
      where d.status='approved' and d.season_weekdays is not null
        and (coalesce(team,false) or d.student_id=actor)
        and coalesce(d.kickoff_start,d.effective_week)<requested+7
        and extract(year from d.effective_week+3)=extract(year from requested+3)
      order by d.student_id,d.effective_week desc,d.reviewed_at desc,d.id desc
    ), eligible as (
      select m.id, m.title, m.starts_at, m.ends_at, m.status,
        extract(isodow from m.starts_at at time zone 'America/Denver')::smallint as day,
        (m.starts_at at time zone 'America/Denver')::date as meeting_date
      from team_attendance_private.season_plan_meetings s
      join public.team_meetings m on m.id=s.meeting_id
      where m.starts_at>=monday and m.starts_at<next_monday
        and m.meeting_type='other' and m.requirement='optional'
        and m.ends_at>m.starts_at
        and extract(isodow from m.starts_at at time zone 'America/Denver') in (1,2,4,5,6)
    ), records as (
      select p.student_id, m.id as meeting_id, m.title, m.starts_at, m.day, m.status, m.ends_at, a.id as attendance_id, a.physical_status, a.checked_in_at, a.left_at,
        m.day=any(p.season_weekdays) as on_schedule,
        mm.required as expected,
        tstzrange(m.starts_at,least(m.ends_at,next_monday),'[)') as offered,
        case when a.physical_status in ('present','late','left_early')
          and greatest(a.checked_in_at,m.starts_at)<least(a.left_at,m.ends_at,next_monday,clock_now)
          and a.checked_in_at is not null and a.left_at is not null
          then tstzrange(greatest(a.checked_in_at,m.starts_at),least(a.left_at,m.ends_at,next_monday,clock_now),'[)')
          else null end as credit
      from approved p join eligible m on m.meeting_date>=p.starts_on
      join public.team_meeting_members mm on mm.meeting_id=m.id and mm.student_id=p.student_id
      left join public.team_attendance a on a.meeting_id=m.id and a.student_id=p.student_id
    ), rolled as (
      select p.student_id,p.commitment,p.target_minutes,
        count(r.day)::integer as meetings,
        count(*) filter(where r.expected and r.ends_at<=clock_now and r.status='finalized')::integer as scheduled_completed,
        count(*) filter(where r.expected and r.ends_at<=clock_now and r.status='finalized' and r.checked_in_at is not null and r.physical_status in ('present','late','left_early'))::integer as scheduled_attended,
        case when bool_or(r.day=6 and r.credit is not null) then 'recorded'
             when bool_or(r.day=6 and r.ends_at<=clock_now and r.status='finalized' and r.attendance_id is not null and r.checked_in_at is null) then 'not_recorded'
             when bool_or(r.day=6 and r.ends_at<=clock_now) then 'review'
             when bool_or(r.day=6) then 'upcoming'
             else 'not_scheduled' end as saturday,
        coalesce(jsonb_agg(jsonb_build_object('title',r.title,'starts_at',r.starts_at,'id',r.meeting_id)
          order by r.starts_at) filter(where not coalesce(team,false) and r.expected),'[]'::jsonb) as expected_meetings,
        coalesce(jsonb_agg(jsonb_build_object('title',r.title,'starts_at',r.starts_at,'id',r.meeting_id)
          order by r.starts_at) filter(where not coalesce(team,false) and not r.on_schedule
            and r.starts_at>clock_now and r.status in ('draft','open')),'[]'::jsonb) as makeup_options,
        coalesce(jsonb_agg(jsonb_build_object('title',r.title,'starts_at',r.starts_at,'id',r.meeting_id)
          order by r.starts_at) filter(where coalesce(team,false) and r.checked_in_at is not null
            and (r.left_at is null or r.left_at<=r.checked_in_at)
            and r.ends_at+interval '30 minutes'<=clock_now),'[]'::jsonb) as checkouts_to_review,
        coalesce(bool_or(r.day=6),false) as saturday_scheduled,
        count(*) filter(where r.day is not null and (
          (r.checked_in_at is not null and (r.left_at is null or r.left_at<=r.checked_in_at)
            and r.ends_at+interval '30 minutes'<=clock_now) or
          (r.attendance_id is null and r.ends_at<=clock_now)))::integer as incomplete,
        count(*) filter(where r.day is not null and r.ends_at<=clock_now and r.status<>'finalized')::integer as unfinalized,
        coalesce(range_agg(r.offered),'{}'::tstzmultirange) as capacity,
        coalesce(range_agg(r.credit),'{}'::tstzmultirange) as attended,
        coalesce(range_agg(r.credit) filter(where r.on_schedule),'{}'::tstzmultirange) as scheduled
      from approved p left join records r on r.student_id=p.student_id
      group by p.student_id,p.commitment,p.target_minutes
    ), totals as (
      select r.*,
        (select floor(coalesce(sum(extract(epoch from upper(i)-lower(i))),0)/60)::integer from unnest(r.capacity) i) as offered_minutes,
        (select floor(coalesce(sum(extract(epoch from upper(i)-lower(i))),0)/60)::integer from unnest(r.attended) i) as credited_minutes,
        (select floor(coalesce(sum(extract(epoch from upper(i)-lower(i))),0)/60)::integer from unnest(r.scheduled) i) as scheduled_minutes
      from rolled r
    )
    select jsonb_agg(jsonb_build_object(
      'student_id', t.student_id, 'commitment',t.commitment, 'target_minutes',t.target_minutes,
      'credited_minutes',t.credited_minutes,'makeup_minutes',t.credited_minutes-t.scheduled_minutes,
      'scheduled_completed',t.scheduled_completed, 'scheduled_attended',t.scheduled_attended,
      'saturday',t.saturday, 'pending_change', exists (
        select 1 from public.team_attendance_shift_declarations pending
        where pending.student_id=t.student_id and pending.status='pending'
          and coalesce(pending.kickoff_start,pending.effective_week)<requested+7
          and extract(year from pending.effective_week+3)=extract(year from requested+3)
      ), 'expected_meetings',t.expected_meetings,
      'makeup_options',t.makeup_options, 'checkouts_to_review',t.checkouts_to_review,
      'incomplete',t.incomplete,'unfinalized',t.unfinalized,'meeting_count',t.meetings,
      'state',case
        when t.meetings=0 then 'not_configured'
        when t.credited_minutes>=t.target_minutes then 'met'
        when not t.saturday_scheduled or t.offered_minutes<t.target_minutes then 'short_week'
        when clock_now<next_monday then 'in_progress'
        when t.incomplete+t.unfinalized>0 then 'needs_review'
        else 'below' end
    ) order by t.student_id) from totals t
  ),'[]'::jsonb);
end $$;
revoke all on function public.team_attendance_weekly_shift_hours(date,boolean) from public,anon,authenticated;
grant execute on function public.team_attendance_weekly_shift_hours(date,boolean) to authenticated;

commit;
