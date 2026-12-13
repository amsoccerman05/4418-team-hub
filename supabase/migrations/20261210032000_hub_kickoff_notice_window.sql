-- Align the Home summary with the existing Attendance kickoff boundary.
-- No notice, warning, or student row is changed.
begin;
do $$
declare original text:=pg_get_functiondef('public.team_dashboard_context()'::regprocedure);
  old_clause constant text:='from public.team_attendance_strikes where student_id=pr.id and rescinded_at is null)';
  -- Home intentionally executes as the caller. Do not grant access to the
  -- private helper or change function execution privileges.
  new_clause constant text:=$clause$from public.team_attendance_strikes where student_id=pr.id and rescinded_at is null and assigned_at>=(case
    when now() >= timestamptz '2027-01-09 00:00:00 America/Denver'
    then timestamptz '2027-01-09 00:00:00 America/Denver'
    else least(date_trunc('year',now() at time zone 'UTC') at time zone 'UTC',timestamptz '2026-01-01 00:00:00 UTC')
    end))$clause$;
begin
  if team_attendance_private.notice_window_start(timestamptz '2027-01-08 23:59:59 America/Denver')
     is distinct from timestamptz '2026-01-01 00:00:00 UTC'
    or team_attendance_private.notice_window_start(timestamptz '2027-01-09 00:00:00 America/Denver')
     is distinct from timestamptz '2027-01-09 00:00:00 America/Denver' then
    raise exception 'Attendance kickoff boundary changed; review the migration';
  end if;
  if position(new_clause in original)>0 then return; end if;
  if (length(original)-length(replace(original,old_clause,'')))/length(old_clause)<>1 then
    raise exception 'Unexpected Home notice-count definition; review the migration';
  end if;
  execute replace(original,old_clause,new_clause);
end $$;
commit;
