import { useEffect, useState } from "react";
import { shiftDay } from "./dataDashboard";
import { rpc, type Data } from "./service";
import { commitments, currentWeek, minutesLabel, weekLabel, type Commitment } from "./shift-schedule-model";

const stateLabels = {
  met: "Target met", below: "Below target", in_progress: "Week in progress", needs_review: "Check records",
  short_week: "Short week", not_configured: "No eligible meetings",
} as const;
type WeeklyRow = {
  student_id: string; commitment: Commitment; target_minutes: number; credited_minutes: number; makeup_minutes: number;
  incomplete: number; unfinalized: number; meeting_count: number; state: keyof typeof stateLabels;
};

export function WeeklyShiftHours({ team = false, data }: { team?: boolean; data: Data }) {
  const [open, setOpen] = useState(false);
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
          {team && <p className="att-muted">
            {sorted.filter(r=>r.state==="met").length} met target · {sorted.filter(r=>r.state==="below").length} below target · {sorted.filter(r=>r.state==="needs_review").length} need review
          </p>}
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
            </li>)}
          </ul>
          <p className="att-muted">Only recorded time within eligible meeting hours counts. Short weeks don’t show as below target. Competition events and offseason meetings don’t count.</p>
        </>}
    </>}
  </details>;
}
