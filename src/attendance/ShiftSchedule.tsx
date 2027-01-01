import { WeeklyShiftHours } from "./WeeklyShiftHours";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CalendarCheck2 } from "lucide-react";
import { rpc, supabase, type Data, type Profile } from "./service";
import {
  commitments, currentWeek, decisions, defaultShiftDrafts, effectiveDeclarations, inputTime, isRegularShiftDay, manualShiftGuidance, minimumManualDays, minutesLabel, weekdayGuidance, mountainDate, kickoffShiftWeek, shiftStartDate,
  parseShifts, plannedMinutes, shiftLabel, statuses, weekDays, weekIsValid, weekLabel,
  type Commitment, type Decision, type Declaration, type ShiftDraft, type ShiftStatus,
} from "./shift-schedule-model";
import "./shift-schedule.css";
import { SeasonShiftWeek } from "./SeasonShiftWeek";
import { meetingDay, type SeasonSession } from "./season-shift-plan";

const table = "team_attendance_shift_declarations";
const columns = "id,student_id,commitment,effective_week,shifts,status,decision,submitted_at,reviewed_at,season_session_ids,season_planned_minutes,season_weekdays,kickoff_start";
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
  const starts = row.kickoff_start ? `Starts at kickoff · ${weekLabel(row.kickoff_start)}` : `Starts the week of ${weekLabel(row.effective_week)}`;
  if (row.season_session_ids) return <>
    <p className="att-muted">{starts} · {minutesLabel(row.season_planned_minutes ?? 0)} in the example week</p>
    <p>{row.season_weekdays?.map(day=>weekDays[day-1]).join(", ")} · Repeats through the season’s regular meetings</p>
    {row.decision && <p>{decisions[row.decision]}.</p>}
  </>;
  return <>
    <p className="att-muted">{starts} · {minutesLabel(plannedMinutes(row.shifts))} planned per week · Mountain Time</p>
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

export function ShiftSchedule({ profile, data, canSubmit, canManage }: {
  profile: Profile; data: Data; canSubmit: boolean; canManage: boolean;
}) {
  const [view, setView] = useState<"mine" | "team">(canSubmit ? "mine" : "team");
  const [canReview, setCanReview] = useState(false);
  const team = (canManage || canReview) && (view === "team" || !canSubmit);
  const weekNow = currentWeek();
  const today = mountainDate();
  const beforeFirstRegularWeek = today < kickoffShiftWeek;
  const firstPlanWeek = beforeFirstRegularWeek ? kickoffShiftWeek : weekNow;
  const [rows, setRows] = useState<Declaration[]>([]);
  const [loaded, setLoaded] = useState("");
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [commitment, setCommitment] = useState<Commitment | "">("");
  const [week, setWeek] = useState(() => firstPlanWeek);
  const [setupWeek, setSetupWeek] = useState("");
  const [days, setDays] = useState<ShiftDraft[]>(defaultShiftDrafts);
  const [sessions, setSessions] = useState<SeasonSession[]>([]);
  const [sessionLoadKey, setSessionLoadKey] = useState("");
  const [sessionError, setSessionError] = useState(false);
  const [rosterMeetingId, setRosterMeetingId] = useState("");
  const [filter, setFilter] = useState<ShiftStatus>("pending");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(15);
  const earliestWeek = team ? weekNow : firstPlanWeek;
  const loadKey = `${profile.id}:${team}:${canReview}:${generation}`;
  const current = loaded === loadKey;
  const { shifts, error: shiftError } = parseShifts(days);
  const manual = commitment ? manualShiftGuidance(days, commitment) : null;
  const manualReady = !!manual && !manual.error && manual.needed === 0;
  const manualMinimum = commitment ? minimumManualDays(days, commitment) : null;
  const validDateChoice = weekIsValid(week, earliestWeek);
  const chosenWeek = team ? setupWeek : week;
  const scheduleWeek = weekIsValid(chosenWeek, earliestWeek) ? chosenWeek : earliestWeek;
  const sessionKey = `${scheduleWeek}:${view}:${generation}`;
  const isRegularMeeting = (session: SeasonSession) => isRegularShiftDay(meetingDay(session.starts_at));
  const offeredSessions = sessionLoadKey === sessionKey ? sessions.filter(s => s.phase && isRegularMeeting(s)) : [];
  const rosterMeeting = sessions.find(s => s.id === rosterMeetingId);
  const canSetPhase = rosterMeeting && isRegularMeeting(rosterMeeting);
  useEffect(() => {
    let alive = true;
    void rpc("team_attendance_season_plan_sessions", { week: scheduleWeek }).then(result => {
      if (!alive) return;
      setSessions(Array.isArray(result) ? result : []);
      setSessionError(false); setSessionLoadKey(sessionKey);
    }).catch(() => {
      if (!alive) return;
      setSessions([]); setSessionError(true); setSessionLoadKey(sessionKey);
    });
    return () => { alive = false; };
  }, [scheduleWeek, sessionKey]);

  useEffect(() => {
    let alive = true;
    setCanReview(false);
    void rpc("team_attendance_can_review_shifts", {}).then(result => {
      if (alive) setCanReview(result === true);
    }).catch(() => { if (alive) setCanReview(false); });
    return () => { alive = false; };
  }, [profile.id, generation]);

  useEffect(() => {
    if (team && !canReview) {
      setRows([]);
      setReadFailed(false);
      setLoaded(loadKey);
      return;
    }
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
  }, [loadKey, profile.id, team, canReview]);

  const names = useMemo(() => new Map([
    ...(data.policy?.people ?? []).map(p => [p.id, p.name] as const),
    ...data.members.map(p => [p.student_id, p.display_name] as const),
  ]), [data]);
  const nameOf = (id: string) => names.get(id) ?? "Member name unavailable";
  const ownRows = current && !team ? rows.filter(r => r.student_id === profile.id) : [];
  const pending = ownRows.find(r => r.status === "pending");
  const effective = effectiveDeclarations(ownRows, weekNow, today);
  const teamRows = current && team ? rows.filter(r => r.student_id !== profile.id && r.status === filter
    && nameOf(r.student_id).toLowerCase().includes(search.trim().toLowerCase())) : [];

  const changeView = (next: "mine" | "team") => { setError(""); setDone(""); setView(next); setLimit(15); };
  const refresh = () => { setError(""); setDone(""); setRows([]); setGeneration(g => g + 1); };
  const changeDay = (index: number, patch: Partial<ShiftDraft>) =>
    setDays(d => d.map((day, i) => i === index ? { ...day, ...patch } : day));
  function copyFrom(row: Declaration) {
    setCommitment(row.commitment);
    setWeek(row.effective_week >= firstPlanWeek ? row.effective_week : firstPlanWeek);
    setDays(defaultShiftDrafts().map((day, i) => {
      if (!isRegularShiftDay(i + 1)) return day;
      const s = row.shifts.find(s => s.day === i + 1);
      const checked = row.season_weekdays ? row.season_weekdays.includes(i+1) : !!s;
      return { ...day, checked: i === 5 || checked, ...(s ? {start: inputTime(s.start), end: inputTime(s.end)} : {}) };
    }));
    setError(""); setDone("Copied to the form. Review it before submitting.");
  }
  async function saveSeasonPlan(ids: string[]) {
    if (!commitment || !validDateChoice || !weekIsValid(scheduleWeek, earliestWeek)) return;
    // Legacy columns remain present for compatibility. The backend validates
    // and stores the true selected meeting IDs and elapsed minutes.
    const times = new Intl.DateTimeFormat("en-US",{ timeZone:"America/Denver", hour:"2-digit", minute:"2-digit", hourCycle:"h23" });
    const selected = offeredSessions.filter(s => ids.includes(s.id));
    const byDay = new Map<number,{ day:number; start:number; end:number }>();
    for (const meeting of selected) {
      const day = meetingDay(meeting.starts_at);
      const mins = (stamp: string) => { const [h,m] = times.format(new Date(stamp)).split(":").map(Number); return h*60+m; };
      const start = mins(meeting.starts_at), end = mins(meeting.ends_at);
      if (end <= start) { setError("This meeting crosses midnight. Please ask leadership to review its times."); return; }
      const prior = byDay.get(day);
      byDay.set(day, { day, start: Math.min(prior?.start ?? start,start), end: Math.max(prior?.end ?? end,end) });
    }
    await submit(undefined, ids, [...byDay.values()]);
  }
  async function submit(event?: FormEvent<HTMLFormElement>, seasonIds?: string[], seasonShifts = shifts) {
    event?.preventDefault();
    if (sessionLoadKey !== sessionKey || sessionError || (!seasonIds && offeredSessions.length)) return;
    if (lock.current || !current || readFailed || !canSubmit || team || pending) return;
    const startWeek = seasonIds ? scheduleWeek : week;
    if (!commitment || !weekIsValid(startWeek, earliestWeek) || (!seasonIds && !manualReady)) {
      setError(!commitment ? "Choose full-time or part-time." : !weekIsValid(week, earliestWeek)
        ? "Choose a Monday in the current week or a future week." : shiftError || "Choose enough weekdays to reach your weekly hours.");
      return;
    }
    lock.current = true; setBusy(true); setError(""); setDone("");
    try {
      const { data: result, error } = await supabase!.from(table)
        .insert({ student_id: profile.id, commitment, effective_week: startWeek, shifts: seasonShifts, ...(seasonIds ? { season_session_ids: seasonIds } : {}) }).select(columns).single();
      if (error) {
        setError(error.code === "23505" ? "You already have a pending schedule. Refresh to see it."
          : seasonIds ? "Couldn’t submit this week. Refresh the meeting choices or ask leadership to check the schedule." : "Couldn’t confirm the submission. Refresh to check; your form is still here.");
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
        } else setDone(status === "approved" ? (row.season_session_ids ? "Season schedule approved. Future regular meetings were updated." : "Schedule approved. Meeting rosters were not changed.") : "Changes requested.");
      }
    } catch { setError("Couldn’t confirm the update. Refresh to see the current status."); }
    finally { lock.current = false; setBusy(false); }
  }

  async function setMeetingPhase(phase: string | null) {
    if (!canManage || !team || !rosterMeetingId || sessionLoadKey !== sessionKey || lock.current || (phase && !canSetPhase)) return;
    lock.current = true; setBusy(true); setDone(""); setError("");
    try {
      await rpc("team_attendance_set_season_plan_meeting", { meeting_id: rosterMeetingId, phase });
      setGeneration(g=>g+1);
      setDone(phase ? "Meeting added to shift planning." : "Meeting removed from shift planning.");
    } catch {
      setError("That meeting could not be changed. Check that it’s still future, optional, and not tied to an approved plan.");
    } finally { lock.current=false; setBusy(false); }
  }
  return <div className="att-shift-workspace">
    <div className="att-dashboard-heading">
      <div><h2><CalendarCheck2 size={21} aria-hidden="true"/> Shift schedule</h2>
        <p>Choose your regular attendance days for the season.</p></div>
      <button type="button" className="att-secondary" disabled={!current || busy} onClick={refresh}>Refresh schedules</button>
    </div>
    <p className="att-muted att-shift-explainer">Your approved days repeat at regular build- and competition-season meetings. Competitions are separate. Your schedule is private to you and attendance leadership; the PM, PTM or a mentor can review it.</p>
    {canSubmit && profile.role === "admin_lead" && <p className="att-muted">Admin Leads also need to submit their own schedule.</p>}
    {canSubmit && (canReview || canManage) && <div className="att-shift-actions" role="group" aria-label="Schedule view">
      <button className={team ? "att-secondary" : ""} aria-pressed={!team} disabled={busy} onClick={() => changeView("mine")}>My schedule</button>
      <button className={team ? "" : "att-secondary"} aria-pressed={team} disabled={busy} onClick={() => changeView("team")}>{canReview ? "Team review" : "Meeting setup"}</button>
    </div>}
    {error && <p role="alert" className="att-error">{error}</p>}{done && <p role="status" className="att-success">{done}</p>}
    {!current ? <p role="status">Loading schedule declarations…</p> : readFailed ? null : team ? <>
      {canManage && <details className="att-panel att-shift-card">
        <summary>Set up build and competition season meetings</summary>
        <p>Only mark regular, optional meetings that should use shift plans. Wednesday and Sunday meetings, competition travel, and separately assigned events are not recurring shifts.</p>
        <label>Planning week<input type="date" value={setupWeek} min={weekNow} onChange={e=>{setSetupWeek(e.target.value);setRosterMeetingId("");}}/></label>
        <label>Eligible regular meeting<select value={rosterMeetingId} onChange={e=>setRosterMeetingId(e.target.value)}>
          <option value="">Choose a meeting</option>
          {sessionLoadKey === sessionKey && sessions.filter(m => isRegularMeeting(m) || m.phase).map(m=><option key={m.id} value={m.id}>{m.title} · {new Date(m.starts_at).toLocaleDateString("en-US",{timeZone:"America/Denver"})}{m.phase ? ` · ${m.phase}` : ""}</option>)}
        </select></label>
        <div className="att-shift-actions">
          <button disabled={busy || !canSetPhase} onClick={()=>void setMeetingPhase("build")}>Use for build season</button>
          <button disabled={busy || !canSetPhase} onClick={()=>void setMeetingPhase("competition")}>Use for competition season</button>
          <button className="att-secondary" disabled={busy || !rosterMeetingId} onClick={()=>void setMeetingPhase(null)}>Remove from shift planning</button>
        </div>
      </details>}
      {canReview && <>
      <div className="att-panel att-grid">
        <label>Declaration status<select value={filter} onChange={e => { setFilter(e.target.value as ShiftStatus); setLimit(15); }}>
          {Object.entries(statuses).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
        </select></label>
        <label>Find a student<input type="search" value={search} onChange={e => { setSearch(e.target.value); setLimit(15); }}/></label>
      </div>
      {!teamRows.length && !error && <p className="att-empty">No declarations match this view.</p>}
      {teamRows.slice(0, limit).map(row => <QueueCard key={row.id} row={row} name={nameOf(row.student_id)} busy={busy} act={(...args) => void act(...args)}/>)}
      {teamRows.length > limit && <button className="att-secondary" onClick={() => setLimit(n => n + 15)}>Show more</button>}
      </>}
    </> : canSubmit && <>
      {effective.current && <section className="att-panel att-shift-card">
        <h3>Current approved schedule · {commitments[effective.current.commitment]}</h3><ScheduleDetails row={effective.current}/>
      </section>}
      {effective.upcoming.length > 0 && <section className="att-panel att-shift-card"><h3>Upcoming approved schedules</h3>
        {effective.upcoming.map(row => <details className="att-record" key={row.id}>
          <summary>{weekLabel(shiftStartDate(row))} · {commitments[row.commitment]}</summary><ScheduleDetails row={row}/>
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
        <p className="att-muted">Choose your commitment and days, then submit. You only need to resubmit when your recurring schedule changes.</p>
        {beforeFirstRegularWeek && week === kickoffShiftWeek && <p className="att-muted">
          Your schedule starts Saturday, Jan. 9 at kickoff. Pick your recurring weekdays from the first regular week, Jan. 11.
        </p>}
        <fieldset className="att-shift-choice-fieldset">
          <legend>1. Participation commitment</legend>
          <div className="att-shift-commitment-choices">
            {(["part_time", "full_time"] as const).map(level => <label className="att-shift-choice" key={level}>
              <input type="radio" name="commitment" required checked={commitment === level} disabled={busy} value={level} onChange={() => setCommitment(level)}/>
              <span><strong>{commitments[level]}</strong><small>{level === "part_time" ? 10 : 16} hours per week</small></span>
            </label>)}
          </div>
        </fieldset>
        <div className="att-shift-effective-date">
          <label>First week (choose a Monday)<input type="date" required min={earliestWeek} value={week} disabled={busy} onChange={e => setWeek(e.target.value)}/></label>
          <p className="att-muted">Change this date only if your schedule will start later.</p>
        </div>
        {!validDateChoice ? <p className="att-muted">Pick a Monday for the week you’re planning.</p> :
          sessionLoadKey !== sessionKey ? <p role="status">Loading eligible meetings…</p> :
          sessionError ? <p className="att-error">Couldn’t load seasonal meetings. Refresh before choosing a plan.</p> :
          offeredSessions.length ? (commitment ? <SeasonShiftWeek key={sessionKey} week={scheduleWeek} sessions={offeredSessions}
            commitment={commitment} busy={busy} selectedDays={days.flatMap((day,i)=>day.checked && i!==5 ? [i+1] : [])}
            onDays={selected=>setDays(old=>old.map((day,i)=>({...day,checked:i===5 || selected.includes(i+1)})))}
            onPlan={ids=>void saveSeasonPlan(ids)}/> :
            <p className="att-muted">Choose full-time or part-time to plan this week.</p>) : !commitment ? <p className="att-muted">Choose full-time or part-time to see the schedule.</p> : <>
        <p className="att-muted">No plan-managed meetings yet. A manual schedule below will not change Attendance.</p>
        <fieldset><legend>2. Weekly shifts (Mountain Time)</legend>
          <p className="att-muted">Saturday is included. Pick the weekdays you’ll attend. Default hours fill in automatically; adjust them only if needed.</p>
          <div className="att-shift-actions att-shift-quick-actions">
            <button type="button" className="att-secondary" disabled={busy || !manualMinimum?.length}
              onClick={()=>manualMinimum && setDays(old=>old.map((day,i)=>({...day,checked:day.checked || manualMinimum.includes(i)})))}>Pick minimum days</button>
            <button type="button" className="att-secondary" disabled={busy || !days.some((d,i)=>i!==5 && d.checked)}
              onClick={()=>setDays(old=>old.map((day,i)=>({...day,checked:i===5})))}>Clear weekdays</button>
          </div>
          {days.map((day, i) => isRegularShiftDay(i + 1) && <div className="att-shift-day" key={weekDays[i]}>
            <label className="att-shift-check"><input type="checkbox" checked={day.checked} disabled={busy || i === 5} onChange={e => changeDay(i,{ checked: e.target.checked })}/>{weekDays[i]}</label>
            {day.checked && <>
              <label><span>{weekDays[i]} start</span><input type="time" required disabled={busy} value={day.start} onChange={e => changeDay(i,{ start: e.target.value })}/></label>
              <label><span>{weekDays[i]} end</span><input type="time" required disabled={busy} value={day.end} onChange={e => changeDay(i,{ end: e.target.value })}/></label>
            </>}
          </div>)}
        </fieldset>
        <div className="att-season-shift-summary" data-target-met={manualReady}>
          <p className="att-season-shift-total" role="status">{manual
            ? (manual.error || <><strong>{minutesLabel(manual.minutes)} of {minutesLabel(manual.target)}</strong> planned<br/>{weekdayGuidance(manual.needed)}</>)
            : "Choose part-time or full-time to see how many weekdays you need."}</p>
          {manual && !manual.error && <progress value={Math.min(manual.minutes, manual.target)} max={manual.target} aria-hidden="true"/>}
          <button disabled={busy || !manualReady}>Submit for review</button>
        </div></>}
      </form>}
      <WeeklyShiftHours data={data}/>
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
