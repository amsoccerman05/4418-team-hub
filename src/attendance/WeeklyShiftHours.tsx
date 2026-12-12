import { useEffect, useState } from "react";
import { shiftDay } from "./dataDashboard";
import { rpc, type Data } from "./service";
import { commitments, currentWeek, minutesLabel, weekLabel, type Commitment } from "./shift-schedule-model";

const stateLabels = {
  met: "Target met", below: "Below target", in_progress: "Week in progress", needs_review: "Check records",
  short_week: "Short week", not_configured: "No eligible meetings",
} as const;
type WeekMeeting = { id: string; title: string; starts_at: string };
const saturdayLabels = {
  recorded: "Attendance recorded", not_recorded: "No attendance recorded",
  review: "Check attendance record", upcoming: "Upcoming", not_scheduled: "Not scheduled",
} as const;
export type WeeklyRow = {
  student_id: string; commitment: Commitment; target_minutes: number; credited_minutes: number; makeup_minutes: number;
  scheduled_completed?: number; scheduled_attended?: number; saturday?: keyof typeof saturdayLabels;
  pending_change?: boolean; expected_meetings?: WeekMeeting[]; makeup_options?: WeekMeeting[];
  checkouts_to_review?: WeekMeeting[];
  incomplete: number; unfinalized: number; meeting_count: number; state: keyof typeof stateLabels;
};

const dayName = (meeting: WeekMeeting) => new Intl.DateTimeFormat("en-US", {
  weekday: "short", timeZone: "America/Denver",
}).format(new Date(meeting.starts_at));

export function reviewFlags(row: WeeklyRow) {
  return [
    ...(row.incomplete ? [`${row.incomplete} attendance ${row.incomplete === 1 ? "record needs" : "records need"} review`] : []),
    ...(row.pending_change ? ["Shift change pending"] : []),
    ...(row.state === "met" && row.makeup_minutes > 0 && row.credited_minutes - row.makeup_minutes < row.target_minutes
      ? ["Reached target with makeup hours"] : []),
    ...(row.saturday === "review" || row.saturday === "not_recorded" ? [`Saturday: ${saturdayLabels[row.saturday]}`] : []),
  ];
}

export function WeeklyShiftHours({ team = false, summary = false, data, openMeeting }: {
  team?: boolean; summary?: boolean; data: Data; openMeeting?: (id: string) => void;
}) {
  const [open, setOpen] = useState(summary);
  const [week, setWeek] = useState(currentWeek);
  const [attempt, setAttempt] = useState(0);
  const [level, setLevel] = useState<Commitment | "">("");
  const [result, setResult] = useState<{ key: string; rows: WeeklyRow[] | null }>();
  const latest = currentWeek();
  const key = `${week}:${attempt}:${team}`;
  useEffect(() => {
    if (!open) return;
    let active = true;
    void rpc("team_attendance_weekly_shift_hours", { week, team_view: team })
      .then(rows => { if (active) setResult({ key, rows: Array.isArray(rows) ? rows as WeeklyRow[] : null }); })
      .catch(() => { if (active) setResult({ key, rows: null }); });
    return () => { active = false; };
  }, [week, team, key, open, data]);
  const rows = result?.key === key ? result.rows : undefined;
  const name = (id: string) => data.policy?.people?.find(p => p.id === id)?.name
    ?? data.members.find(p => p.student_id === id)?.display_name ?? "Member name unavailable";
  const visible = (rows ?? []).filter(r => !level || r.commitment === level);
  const sorted = team ? [...visible].sort((a,b) => name(a.student_id).localeCompare(name(b.student_id))) : visible;
  if (summary) {
    const row = rows?.[0];
    if (!row) return rows === null
      ? <p className="att-muted" role="status">Weekly commitment hours are temporarily unavailable.</p>
      : null;
    const expected = row.expected_meetings ?? [];
    const options = row.makeup_options ?? [];
    return <section className="att-panel att-weekly-hours" aria-label="This week’s attendance">
      <h3>This week’s attendance</h3>
      <p><strong>{minutesLabel(row.credited_minutes)} of {minutesLabel(row.target_minutes)}</strong> credited · {commitments[row.commitment]}</p>
      {expected.length > 0
        ? <p>Expected: {[...new Set(expected.map(dayName))].join(", ")}.</p>
        : <p>No expected meetings are configured for this week.</p>}
      {row.saturday && <p>Saturday: {saturdayLabels[row.saturday]}.</p>}
      {row.credited_minutes < row.target_minutes && options.length > 0 && <div>
        <p>Available for makeup:</p>
        <ul>{options.map(m => <li key={m.id}><button type="button" className="att-secondary" onClick={() => openMeeting?.(m.id)}>{dayName(m)} · {m.title}</button></li>)}</ul>
      </div>}
      {row.pending_change && <p className="att-muted">Your shift change is pending. Your approved schedule still applies.</p>}
      <a href="#attendance/shift-schedule">View shift schedule and weekly hours</a>
    </section>;
  }
  const actionable = team ? sorted.filter(r => reviewFlags(r).length > 0) : [];
  const closed = sorted.filter(r => r.state === "met" || r.state === "below");
  const expectedTotal = sorted.reduce((sum, r) => sum + (r.scheduled_completed ?? 0), 0);
  const attendedTotal = sorted.reduce((sum, r) => sum + (r.scheduled_attended ?? 0), 0);
  const isPastWeek = week < latest;
  return <details className="att-panel att-weekly-hours" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{team ? "Weekly commitment hours" : "My weekly commitment hours"}</summary>
    {open && <>
      <p className="att-muted">Check in and out at any eligible regular meeting in the same week, including on a day you normally have off. Makeup hours count toward your target. Callouts, attendance notices, and your approved schedule stay separate.</p>
      <div className="att-shift-actions">
        <button type="button" className="att-secondary" disabled={week <= shiftDay(latest,-364)} onClick={() => setWeek(shiftDay(week,-7))}>Previous week</button>
        <strong aria-live="polite">Week of {weekLabel(week)} (MT)</strong>
        <button type="button" className="att-secondary" disabled={week >= latest} onClick={() => setWeek(shiftDay(week,7))}>Next week</button>
        {team && <label>Commitment<select value={level} onChange={e => setLevel(e.target.value as Commitment | "")}>
          <option value="">Both levels</option><option value="part_time">Part-time</option><option value="full_time">Full-time</option>
        </select></label>}
        <button type="button" className="att-secondary" onClick={() => setAttempt(n => n+1)}>Refresh hours</button>
      </div>
      {rows === undefined ? <p role="status">Loading weekly hours…</p> :
        rows === null ? <p role="alert">Weekly hours couldn’t be loaded. Try refreshing.</p> :
        !sorted.length ? <p>{rows.length ? "No schedules at this commitment level." : "No approved, attendance-linked schedules for this week yet."}</p> :
        <>
          {team && <div className="att-weekly-hours-list">
            <p><strong>Scheduled meeting coverage:</strong> {expectedTotal > 0
              ? `${attendedTotal} of ${expectedTotal} finalized meeting slots covered (${Math.round(100 * attendedTotal / expectedTotal)}%)`
              : "No finalized scheduled meeting slots."}</p>
            <p><strong>Weekly hours targets:</strong> {isPastWeek && closed.length
              ? `${closed.filter(r => r.state === "met").length} of ${closed.length} met target`
              : `${sorted.filter(r => r.state === "met").length} met target so far`}
              {isPastWeek && ` · ${sorted.length - closed.length} not graded (short, unconfigured, or needs review)`}</p>
          </div>}
          {team && <section aria-label="Attendance review queue" className="att-panel">
            <h3>Attendance review queue</h3>
            <p className="att-muted">Check these before assigning attendance notices. This list doesn’t change the approved schedule or assign notices.</p>
            {actionable.length ? <ul>{actionable.map(row => <li key={row.student_id}>
              <strong>{name(row.student_id)}</strong> · {reviewFlags(row).join(" · ")}
              {(row.checkouts_to_review ?? []).map(m => <div key={m.id}><button type="button" className="att-secondary" onClick={() => openMeeting?.(m.id)}>{dayName(m)} · {m.title}</button></div>)}
              {row.pending_change && <div><a href="#attendance/shift-schedule">Open shift schedules</a></div>}
            </li>)}</ul> : <p>No weekly exceptions to review.</p>}
          </section>}
          <ul className="att-weekly-hours-list" aria-label={team ? "Member weekly hours" : "Your weekly hours"}>
            {sorted.map(row => <li key={row.student_id}>
              <div className="att-weekly-hours-heading">
                <strong>{team ? name(row.student_id) : commitments[row.commitment]}</strong>
                <span className="att-badge">{stateLabels[row.state]}</span>
              </div>
              <p><strong>{minutesLabel(row.credited_minutes)} of {minutesLabel(row.target_minutes)}</strong> credited
                {team && ` · ${commitments[row.commitment]}`}</p>
              <progress aria-label="Weekly hours progress" value={Math.min(row.credited_minutes,row.target_minutes)} max={row.target_minutes}/>
              <p className="att-muted">{minutesLabel(row.credited_minutes-row.makeup_minutes)} on scheduled days · {minutesLabel(row.makeup_minutes)} makeup
                {row.incomplete > 0 && ` · ${row.incomplete} incomplete ${row.incomplete === 1 ? "record" : "records"}`}
                {row.unfinalized > 0 && ` · ${row.unfinalized} meetings not finalized`}</p>
              {row.saturday && <p className="att-muted">Saturday: {saturdayLabels[row.saturday]}</p>}
            </li>)}
          </ul>
          <p className="att-muted">Only recorded time within eligible meeting hours counts. Short weeks don’t show as below target. Competition events and offseason meetings don’t count.</p>
        </>}
    </>}
  </details>;
}
