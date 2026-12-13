import { useEffect, useMemo, useState } from "react";
import { rpc, type Data, type Meeting } from "./service";
import { currentWeek } from "./shift-schedule-model";
import { reviewFlags, type WeeklyRow } from "./WeeklyShiftHours";

export function WeeklyNoticeContext({ data, meeting, studentIds }: {
  data: Data; meeting: Meeting; studentIds: string[];
}) {
  const week = currentWeek(new Date(meeting.starts_at));
  const role = data.policy?.people.find(person => person.id === data.policy?.user_id)?.role;
  const eligible = (role === "mentor" || role === "admin_lead" || role === "admin") &&
    meeting.meeting_type === "other" && meeting.requirement === "optional" &&
    week <= currentWeek() && !!data.policy?.can_read_team;
  const [result, setResult] = useState<{ week: string; rows: WeeklyRow[] | null }>();
  useEffect(() => {
    if (!eligible) return;
    let active = true;
    void rpc("team_attendance_weekly_shift_hours", {week, team_view: true})
      .then(rows => { if (active) setResult({week, rows: Array.isArray(rows) ? rows : null}); })
      .catch(() => { if (active) setResult({week, rows: null}); });
    return () => { active = false; };
  }, [eligible, week, data]);
  const selected = new Set(studentIds);
  const name = useMemo(() => new Map([
    ...data.members.map(p => [p.student_id, p.display_name] as const),
    ...(data.policy?.people ?? []).map(p => [p.id, p.name] as const),
  ]), [data]);
  const local = data.attendance.filter(a => selected.has(a.student_id) && a.meeting_id === meeting.id &&
    (a.review_status === "pending" || (Date.now() >= Date.parse(meeting.ends_at) + 30 * 60_000 &&
      !!a.checked_in_at && (!a.left_at || Date.parse(a.left_at) <= Date.parse(a.checked_in_at)))));
  const flags = (result?.week === week ? result.rows ?? [] : [])
    .filter(r => selected.has(r.student_id)).map(r => ({id: r.student_id, flags: reviewFlags(r)}))
    .filter(r => r.flags.length);
  if (!eligible && !local.length) return null;
  return <section className="att-panel" aria-label="Review before assigning notices">
    <h4>Review before assigning notices</h4>
    {local.length > 0 && <ul>{local.map(a => <li key={a.id}>{name.get(a.student_id) ?? "Team member"}: {[
      ...(a.review_status === "pending" ? ["Attendance request pending"] : []),
      ...(!!a.checked_in_at && (!a.left_at || Date.parse(a.left_at) <= Date.parse(a.checked_in_at)) &&
        Date.now() >= Date.parse(meeting.ends_at) + 30 * 60_000 ? ["Check-out missing or invalid"] : []),
    ].join(" · ")}</li>)}</ul>}
    {eligible && (result?.week !== week ? <p role="status">Checking weekly exceptions…</p> :
      result.rows === null ? <p>Weekly exceptions could not be loaded. Check the attendance data before issuing notices.</p> :
      flags.length ? <ul>{flags.map(r => <li key={r.id}>{name.get(r.id) ?? "Team member"}: {r.flags.join(" · ")}</li>)}</ul> :
      <p>No weekly exceptions found for these attendance records.</p>)}
    {eligible && <p className="att-muted">Weekly hours and makeup do not automatically excuse a scheduled absence. <a href="#attendance/data">Open attendance data</a></p>}
  </section>;
}
