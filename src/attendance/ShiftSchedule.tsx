import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CalendarCheck2 } from "lucide-react";
import { supabase, type Data, type Profile } from "./service";
import {
  commitments, currentWeek, decisions, effectiveDeclarations, inputTime, minutesLabel,
  parseShifts, plannedMinutes, shiftLabel, statuses, weekDays, weekIsValid, weekLabel,
  type Commitment, type Decision, type Declaration, type ShiftDraft, type ShiftStatus,
} from "./shift-schedule-model";
import "./shift-schedule.css";

const table = "team_attendance_shift_declarations";
const columns = "id,student_id,commitment,effective_week,shifts,status,decision,submitted_at,reviewed_at";
const emptyDays = () => weekDays.map(() => ({ checked: false, start: "", end: "" }));
const recentFirst = (a: Declaration, b: Declaration) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at);
const selectPage = 100;
async function readSchedules(id: string, team: boolean, signal: AbortSignal) {
  const rows: Declaration[] = [];
  for (let from = 0; ; from += selectPage) {
    const base = supabase!.from(table).select(columns).order("submitted_at", { ascending: false }).order("id");
    const { data, error } = await (team ? base.neq("student_id", id) : base.eq("student_id", id))
      .range(from, from + selectPage - 1).abortSignal(signal);
    if (error) throw error;
    rows.push(...data as Declaration[]);
    if (data.length < selectPage) return rows;
  }
}

function ScheduleDetails({ row }: { row: Declaration }) {
  return <>
    <p className="att-muted">Starts the week of {weekLabel(row.effective_week)} · {minutesLabel(plannedMinutes(row.shifts))} planned per week · Mountain Time</p>
    {row.decision && <p>{decisions[row.decision]}.</p>}
    <ul className="att-shift-list">{[...row.shifts].sort((a,b) => a.day - b.day).map(s => <li key={s.day}>{shiftLabel(s)}</li>)}</ul>
  </>;
}
function QueueCard({ row, name, busy, act }: {
  row: Declaration; name: string; busy: boolean;
  act: (row: Declaration, status: ShiftStatus, reason?: Decision) => void;
}) {
  const [reason, setReason] = useState<Decision | "">("");
  return <article className="att-panel att-shift-card">
    <h3>{name} · {commitments[row.commitment]}</h3>
    <p className="att-badge">{statuses[row.status]}</p>
    <ScheduleDetails row={row}/>
    {row.status === "pending" && <div className="att-shift-actions">
      <button type="button" disabled={busy} onClick={() => act(row,"approved")}>Approve schedule</button>
      <label>Reason for requesting changes<select value={reason} onChange={e => setReason(e.target.value as Decision | "")}>
        <option value="">Choose a reason</option>
        {Object.entries(decisions).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>
      <button type="button" className="att-secondary" disabled={busy || !reason}
        onClick={() => reason && act(row,"changes_requested",reason)}>Request changes</button>
    </div>}
  </article>;
}

export function ShiftSchedule({ profile, data, canSubmit, canReview }: {
  profile: Profile; data: Data; canSubmit: boolean; canReview: boolean;
}) {
  const [view, setView] = useState<"mine" | "team">(canSubmit ? "mine" : "team");
  const team = canReview && (view === "team" || !canSubmit);
  const [rows, setRows] = useState<Declaration[]>([]);
  const [loaded, setLoaded] = useState("");
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [commitment, setCommitment] = useState<Commitment | "">("");
  const [week, setWeek] = useState("");
  const [days, setDays] = useState<ShiftDraft[]>(emptyDays);
  const [filter, setFilter] = useState<ShiftStatus>("pending");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(15);
  const weekNow = currentWeek();
  const loadKey = `${profile.id}:${team}:${generation}`;
  const current = loaded === loadKey;
  const { shifts, error: shiftError } = parseShifts(days);

  useEffect(() => {
    const cancel = new AbortController();
    void readSchedules(profile.id, team, cancel.signal).then(result => {
      if (cancel.signal.aborted) return;
      setRows(result);
      setReadFailed(false);
      setLoaded(loadKey);
    }).catch(() => {
      if (cancel.signal.aborted) return;
      setRows([]);
      setReadFailed(true);
      setError("Schedules couldn’t be loaded. Try refreshing this view.");
      setLoaded(loadKey);
    });
    return () => cancel.abort();
  }, [loadKey, profile.id, team]);

  const names = useMemo(() => new Map([
    ...(data.policy?.people ?? []).map(p => [p.id, p.name] as const),
    ...data.members.map(p => [p.student_id, p.display_name] as const),
  ]), [data]);
  const nameOf = (id: string) => names.get(id) ?? "Member name unavailable";
  const ownRows = current && !team ? rows.filter(r => r.student_id === profile.id) : [];
  const pending = ownRows.find(r => r.status === "pending");
  const effective = effectiveDeclarations(ownRows, weekNow);
  const teamRows = current && team ? rows.filter(r => r.student_id !== profile.id && r.status === filter
    && nameOf(r.student_id).toLowerCase().includes(search.trim().toLowerCase())) : [];

  const changeView = (next: "mine" | "team") => { setError(""); setDone(""); setView(next); setLimit(15); };
  const refresh = () => { setError(""); setDone(""); setRows([]); setGeneration(g => g + 1); };
  const changeDay = (index: number, patch: Partial<ShiftDraft>) =>
    setDays(d => d.map((day, i) => i === index ? { ...day, ...patch } : day));
  function copyFrom(row: Declaration) {
    setCommitment(row.commitment);
    setWeek(row.effective_week >= weekNow ? row.effective_week : "");
    setDays(emptyDays().map((day, i) => {
      const s = row.shifts.find(s => s.day === i + 1);
      return s ? { checked: true, start: inputTime(s.start), end: inputTime(s.end) } : day;
    }));
    setError(""); setDone("Copied to the form. Review it before submitting.");
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !current || readFailed || !canSubmit || team || pending) return;
    if (!commitment || !weekIsValid(week, weekNow) || shiftError) {
      setError(!commitment ? "Choose full-time or part-time." : !weekIsValid(week, weekNow)
        ? "Choose a Monday in the current week or a future week." : shiftError);
      return;
    }
    lock.current = true; setBusy(true); setError(""); setDone("");
    try {
      const { data: result, error } = await supabase!.from(table)
        .insert({ student_id: profile.id, commitment, effective_week: week, shifts }).select(columns).single();
      if (error) {
        setError(error.code === "23505" ? "You already have a pending schedule. Refresh to see it."
          : "Couldn’t confirm the submission. Refresh to check; your form is still here.");
      } else {
        const row = result as Declaration;
        if (row.student_id !== profile.id) throw new Error("Account changed");
        setRows(old => [row, ...old]);
        setDone("Schedule submitted for review.");
      }
    } catch {
      setError("Couldn’t confirm the submission. Refresh to check; your form is still here.");
    } finally { lock.current = false; setBusy(false); }
  }
  async function act(row: Declaration, status: ShiftStatus, reason?: Decision) {
    if (lock.current || !current || readFailed || row.status !== "pending") return;
    if (status === "withdrawn" ? team || !canSubmit || row.student_id !== profile.id
      : !team || !canReview || row.student_id === profile.id || !["approved","changes_requested"].includes(status)) return;
    lock.current = true; setBusy(true); setError(""); setDone("");
    try {
      const { data: result, error } = await supabase!.from(table)
        .update({ status, decision: reason ?? null }).eq("id", row.id).eq("status", "pending").select(columns).maybeSingle();
      if (error || !result) setError("Couldn’t confirm the update. Refresh to see the current status.");
      else {
        setRows(old => old.map(r => r.id === row.id ? result as Declaration : r));
        if (status === "withdrawn") {
          copyFrom(row);
          setDone("Proposal withdrawn. Edit the copied schedule and submit again.");
        } else setDone(status === "approved" ? "Schedule approved. Meeting rosters were not changed." : "Changes requested.");
      }
    } catch { setError("Couldn’t confirm the update. Refresh to see the current status."); }
    finally { lock.current = false; setBusy(false); }
  }

  return <div className="att-shift-workspace">
    <div className="att-dashboard-heading">
      <div><h2><CalendarCheck2 size={21} aria-hidden="true"/> Shift schedule</h2>
        <p>Declare your commitment and set the days and times you plan to attend.</p></div>
      <button type="button" className="att-secondary" disabled={!current || busy} onClick={refresh}>Refresh schedules</button>
    </div>
    <p className="att-muted">Schedules are private to the student and attendance leadership. Approval records the agreement only. It does not change meeting rosters, recorded attendance, or notices.</p>
    {canSubmit && canReview && <div className="att-shift-actions" role="group" aria-label="Schedule view">
      <button className={team ? "att-secondary" : ""} aria-pressed={!team} disabled={busy} onClick={() => changeView("mine")}>My schedule</button>
      <button className={team ? "" : "att-secondary"} aria-pressed={team} disabled={busy} onClick={() => changeView("team")}>Team review</button>
    </div>}
    {error && <p role="alert" className="att-error">{error}</p>}{done && <p role="status" className="att-success">{done}</p>}
    {!current ? <p role="status">Loading schedule declarations…</p> : readFailed ? null : team ? <>
      <div className="att-panel att-grid">
        <label>Declaration status<select value={filter} onChange={e => { setFilter(e.target.value as ShiftStatus); setLimit(15); }}>
          {Object.entries(statuses).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </select></label>
        <label>Find a student<input type="search" value={search} onChange={e => { setSearch(e.target.value); setLimit(15); }}/></label>
      </div>
      {!teamRows.length && !error && <p className="att-empty">No declarations match this view.</p>}
      {teamRows.slice(0, limit).map(row => <QueueCard key={row.id} row={row} name={nameOf(row.student_id)} busy={busy} act={(...args) => void act(...args)}/>)}
      {teamRows.length > limit && <button className="att-secondary" onClick={() => setLimit(n => n + 15)}>Show more</button>}
    </> : canSubmit && <>
      {effective.current && <section className="att-panel att-shift-card">
        <h3>Current approved schedule · {commitments[effective.current.commitment]}</h3><ScheduleDetails row={effective.current}/>
      </section>}
      {effective.upcoming.length > 0 && <section className="att-panel att-shift-card"><h3>Upcoming approved schedules</h3>
        {effective.upcoming.map(row => <details className="att-record" key={row.id}>
          <summary>{weekLabel(row.effective_week)} · {commitments[row.commitment]}</summary><ScheduleDetails row={row}/>
        </details>)}</section>}
      {pending ? <section className="att-panel att-shift-card"><h3>Pending review · {commitments[pending.commitment]}</h3>
        <ScheduleDetails row={pending}/>
        <details><summary>Need to change this proposal?</summary>
          <p>Withdraw it and resubmit. An existing approved schedule stays on file.</p>
          <button type="button" className="att-secondary" disabled={busy}
            onClick={() => void act(pending,"withdrawn")}>Withdraw pending proposal</button>
        </details>
      </section> : <form className="att-panel att-shift-card" onSubmit={submit}>
        <h3>Submit a schedule</h3>
        <div className="att-grid">
          <label>Participation commitment<select required value={commitment} onChange={e => setCommitment(e.target.value as Commitment | "")}>
            <option value="">Choose one</option><option value="full_time">Full-time</option><option value="part_time">Part-time</option>
          </select></label>
          <label>First week (choose a Monday)<input type="date" required min={weekNow} value={week} onChange={e => setWeek(e.target.value)}/></label>
        </div>
        <fieldset><legend>Weekly shifts (Mountain Time)</legend>
          <p className="att-muted">Select the days you’ll attend and enter your planned hours. Leave days off unchecked. No personal reasons needed.</p>
          {days.map((day, i) => <div className="att-shift-day" key={weekDays[i]}>
            <label className="att-shift-check"><input type="checkbox" checked={day.checked} onChange={e => changeDay(i,{ checked: e.target.checked })}/>{weekDays[i]}</label>
            {day.checked && <>
              <label><span>{weekDays[i]} start</span><input type="time" required value={day.start} onChange={e => changeDay(i,{ start: e.target.value })}/></label>
              <label><span>{weekDays[i]} end</span><input type="time" required value={day.end} onChange={e => changeDay(i,{ end: e.target.value })}/></label>
            </>}
          </div>)}
        </fieldset>
        <div className="att-shift-actions"><p><strong>{shiftError ? "—" : minutesLabel(plannedMinutes(shifts))}</strong> planned per week</p>
          <button disabled={busy}>Submit for review</button>
        </div>
      </form>}
      {ownRows.some(row => row.status !== "pending") && <details className="att-panel att-shift-card">
        <summary>Previous declarations</summary>
        {ownRows.filter(r => r.status !== "pending").sort(recentFirst).map(row => <article key={row.id} className="att-record">
          <h4>{commitments[row.commitment]} · {statuses[row.status]}</h4>
          <ScheduleDetails row={row}/>
          {!pending && <button type="button" disabled={busy} className="att-secondary" onClick={() => copyFrom(row)}>Copy into a new proposal</button>}
        </article>)}
      </details>}
    </>}
  </div>;
}
