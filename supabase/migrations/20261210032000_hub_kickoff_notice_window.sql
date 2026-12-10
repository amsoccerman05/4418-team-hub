-- Align the Home summary with the existing Attendance kickoff boundary.
-- No notice, warning, or student row is changed.
begin;
do $$
declare original text:=pg_get_functiondef('public.team_dashboard_context()'::regprocedure);
  old_clause constant text:='from public.team_attendance_strikes where student_id=pr.id and rescinded_at is null)';
  new_clause constant text:='from public.team_attendance_strikes where student_id=pr.id and rescinded_at is null and assigned_at>=team_attendance_private.notice_window_start(now()))';
begin
  if position(new_clause in original)>0 then return; end if;
  if (length(original)-length(replace(original,old_clause,'')))/length(old_clause)<>1 then
    raise exception 'Unexpected Home notice-count definition; review the migration';
  end if;
  execute replace(original,old_clause,new_clause);
end $$;
commit;
