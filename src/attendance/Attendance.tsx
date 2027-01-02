import { FamilyPublication } from './FamilyPublication';
import { WeeklyNoticeContext } from "./WeeklyNoticeContext";
import { CalendarDays, RefreshCw, Plus } from "lucide-react";
import { WeeklyShiftHours } from "./WeeklyShiftHours";
import { AttendanceDataDashboard } from "./AttendanceDataDashboard";
import { canSeeAttendanceData } from "./dataDashboard";
import { ShiftSchedule } from "./ShiftSchedule";
import { AdultCoverage } from "./AdultCoverage";
import { maySubmitShifts, mayManageShiftMeetings, currentWeek, mountainDate } from "./shift-schedule-model";
import { PolicyHelp, LeadershipDashboard, MemberAttendance, StrikeWorkspace } from "./PolicyDashboard";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  supabase,
  isManager,
  canParticipate,
  loadData,
  loadHistory,
  manage,
  rpc,
  summary,
  strikeAction, canReview, requiresMentorReview, checkInControls, noticeTiming, inStrikeYear,
  label,
  meetingState,
  attendanceDuration,
  canCheckOut as checkoutAllowed, checkoutCompletionWarning,
  type Profile,
  type Data,
  type Meeting,
  type Attendance,
  type Member,
  type History,
} from "./service";
import "./attendance.css";
import { occurrences, type Repeat } from "./recurrence";
import { MeetingCalendar } from "./Calendar";
import { AttendanceHowTo } from "./HowTo";
import { OutreachHours, OutreachTimeCorrection } from "./OutreachHours";
import { VolunteerHours } from "./volunteer/VolunteerHours";
import { MeetingEditor } from "./MeetingEditor";
import { ParticipantRosterSync } from "./ParticipantRosterSync";
import { AutomaticAbsencePreview } from "./AutomaticAbsencePreview";
import { attendanceMeetingId } from "./meeting-route";
import { defaultNoticeTime, resolveNoticeTime } from "./notice-time";
import { checkInSuccessMessage } from "./checkInResult";
import { automaticAbsenceStrikePreview, automaticAbsenceFinalizationConfirmation, automaticAbsenceCorrection } from "./automaticAbsenceStrikes";
const time = (s: string | null) =>
  s
    ? new Date(s).toLocaleString([], {
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "—";
const clockTime = (value: string) => new Date(value).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});
const meetingTime = (m: Meeting) => `${new Date(m.starts_at).toLocaleDateString([], {month:"short",day:"numeric",year:"numeric"})} · ${clockTime(m.starts_at)} – ${new Date(m.starts_at).toDateString()===new Date(m.ends_at).toDateString()?clockTime(m.ends_at):time(m.ends_at)}`;
const recordTime = (value: string, m: Meeting) => new Date(value).toDateString()===new Date(m.starts_at).toDateString()?clockTime(value):time(value);
const localTime = (s: string | null) =>
  s
    ? new Date(new Date(s).getTime() - new Date(s).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16)
    : "";
const fields = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return new FormData(e.currentTarget);
};
const text = (f: FormData, k: string) => String(f.get(k) ?? "");
const errorText = (e: unknown) =>
  e instanceof Error
    ? e.message
    : typeof e === "object" && e && "message" in e
      ? String(e.message)
      : "Could not complete the request. Try again.";
function Stats({ data, id }: { data: Data; id: string }) {
  const s = summary(data, id);
  return (
    <div className="attendance-stats">
      <span>
        <strong>{s.percent === null ? "—" : `${s.percent}%`}</strong> Attendance
        · {s.attended}/{s.total} required, completed meetings
      </span>
      <span>
        <strong>{s.late}</strong> Late · {s.early} left early
      </span>
      <span>
        <strong>{s.strikes}</strong> Active attendance notices{" "}
        <small>{strikeAction(s.strikes)}</small>
      </span>
    </div>
  );
}
export function AttendanceHub({
  workspace,
  tab,
  route = location.hash,
}: {
  workspace: boolean;
  tab: string;
  route?: string;
}) {
  const [profile, setProfile] = useState<Profile | null>(null),
    [signedIn, setSignedIn] = useState(false),
    [loadAttempt, setLoadAttempt] = useState(0),
    [loading, setLoading] = useState(!!supabase),
    [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const running = useRef<symbol|null>(null);
  const currentRoute = useRef(route);
  currentRoute.current = route;
  useEffect(() => { setError(""); setMessage(""); }, [route]);
  useEffect(() => {
    if (!supabase) return;
    let mounted = true;
    let currentUser: string | null | undefined;
    const { data: subscription } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const nextUser = session?.user.id ?? null;
        // Focus and token refresh can repeat SIGNED_IN for the same account.
        // Keep the mounted workspace (modal, filters and loaded data) intact.
        if (nextUser === currentUser && event !== "USER_UPDATED") return;
        currentUser = nextUser;
        const gen = ++generation.current;
        running.current = null;
        setBusy(false);
        setMessage("");
        setProfile(null);
        setData(null);
        setError("");
        setSignedIn(!!session);
        setLoading(!!session);
        if (!session) return;
        // Fetch outside the synchronous auth callback to avoid auth lock contention.
        setTimeout(() => {
          void (async () => {
            try {
              const { data: p, error: e } = await supabase!
                .from("profiles")
                .select("id,display_name,role,active")
                .eq("id", session.user.id)
                .single();
              if (e) throw e;
              if (
                !p.active ||
                !["student", "project_lead", "lead", "admin_lead", "admin", "mentor"].includes(p.role)
              )
                throw new Error(
                  "Attendance access requires an active student or leadership account.",
                );
              const d = await loadData(isManager(p));
              if (mounted && gen === generation.current) {
                setProfile(p);
                setData(d);
              }
            } catch (e) {
              if (mounted && gen === generation.current) setError(errorText(e));
            } finally {
              if (mounted && gen === generation.current) setLoading(false);
            }
          })();
        }, 0);
      },
    );
    return () => {
      mounted = false;
      generation.current++;
      subscription.subscription.unsubscribe();
    };
  }, [loadAttempt]);
  async function run(work: () => Promise<unknown>, success: string | ((result: unknown) => string) = "Saved", afterRefresh?: () => void) {
    if (running.current) return;
    const action = Symbol();
    running.current = action;
    const actionRoute = route;
    let workCompleted = false;
    setBusy(true);
    setError("");
    setMessage("");
    const gen = generation.current;
    try {
      const result = await work();
      const successMessage = typeof success === "function" ? success(result) : success;
      workCompleted = true;
      // A clock tick can remove the current-meeting card at the grace deadline.
      // Keep the server acknowledgment at workspace level as well as in the card.
      if (successMessage === "Check-out recorded" && gen === generation.current && actionRoute === currentRoute.current) setMessage(successMessage);
      if (profile) {
        const d = await loadData(isManager(profile));
        if (gen === generation.current) setData(d);
      }
      if (gen === generation.current && actionRoute === currentRoute.current) { setMessage(successMessage); afterRefresh?.(); }
    } catch (e) {
      if (gen === generation.current && actionRoute === currentRoute.current) setError(workCompleted && afterRefresh ? "Meeting saved, but the refreshed view could not be loaded. Your draft is kept. Choose Refresh meeting to verify the saved details." : errorText(e));
    } finally {
      if (running.current === action) { running.current = null; setBusy(false); }
    }
  }
  return (
    <section
      id="attendance"
      className={`attendance-section ${workspace ? "att-workspace" : ""}`}
      aria-labelledby="attendance-heading"
    >
      <div className="section-heading">
        <div>
          {workspace ? (
            <>
              <span className="att-eyebrow">Team workspace</span>
              <h1 id="attendance-heading">Attendance</h1>
            </>
          ) : (
            <h2 id="attendance-heading">Attendance</h2>
          )}
          <p>Meetings, check-ins, and the people who keep the team moving.</p>
        </div>

      </div>
      {!supabase ? (
        <div className="att-panel">
          Attendance setup is pending. Your team’s existing sign-in will be
          available here once configured.
        </div>
      ) : (
        <>
          {error && (
            <p className="att-error" role="alert">
              {error}
            </p>
          )}
          {busy ? <p className="att-progress" role="status">Updating attendance…</p> : message && <p className="att-success" role="status">{message}</p>}
          {loading ? (
            <p role="status">Loading attendance…</p>
          ) : !profile && signedIn ? (
            <div>
              <p>Attendance could not be loaded. Check the message above, then try again. You can still open your permitted apps.</p>
              <button className="att-secondary" onClick={() => setLoadAttempt(x => x + 1)}>Retry attendance</button>
            </div>
          ) : !profile ? (
            <p>Sign in to Team Hub to open Attendance.</p>
          ) : (
            data && (
              <>
                <div className="att-toolbar att-account-toolbar">
                  <span>Welcome, <strong>{profile.display_name}</strong></span>
                  <button
                    className="att-secondary"
                    disabled={busy}
                    onClick={() => void run(async () => {}, "Refreshed")}
                  >
                    <RefreshCw size={15} aria-hidden="true"/> Refresh
                  </button>
                  {!workspace && (
                    <a className="att-link-button" href="#attendance">
                      {isManager(profile)
                        ? "Manage attendance"
                        : "My Attendance"}{" "}
                      →
                    </a>
                  )}
                </div>
                {!workspace && (
                  <>
                    {!isManager(profile) && (
                      <PersonalCallouts data={data} id={profile.id} />
                    )}
                    {isManager(profile) ? (
                      <div className="attendance-stats">
                        <span>
                          <strong>
                            {
                              data.meetings.filter((m) => m.status === "open")
                                .length
                            }
                          </strong>{" "}
                          Open meetings
                        </span>
                        <span>
                          <strong>
                            {
                              data.attendance.filter(
                                (a) => a.review_status === "pending",
                              ).length
                            }
                          </strong>{" "}
                          Attendance requests to review
                        </span>
                        <span>
                          <strong>
                            {
                              data.members.filter(
                                (m) => summary(data, m.student_id).strikes >= 2,
                              ).length
                            }
                          </strong>{" "}
                          Students requiring attendance notice action
                        </span>
                      </div>
                    ) : (
                      <Stats data={data} id={profile.id} />
                    )}
                    {isManager(profile) && (
                      <div className="att-toolbar att-callouts">
                        <a href="#attendance/calendar">Open calendar →</a>
                        <a href="#attendance/notices">
                          Review attendance requests →
                        </a>
                        <a href="#attendance/strikes">
                          Review attendance notice actions →
                        </a>
                      </div>
                    )}
                  </>
                )}
                {workspace && (
                  <fieldset disabled={busy} className="att-fieldset">
                    <Workspace
                      data={data}
                      profile={profile}
                      tab={tab}
                      route={route}
                      run={run}
                      busy={busy}
                      error={error}
                      message={message}
                    />
                  </fieldset>
                )}
              </>
            )
          )}
        </>
      )}
    </section>
  );
}
type Run = (work: () => Promise<unknown>, success?: string | ((result: unknown) => string), afterRefresh?: () => void) => Promise<void>;
function AttendanceTimes({a,m,now}:{a:Attendance;m:Meeting;now:number}) {
 const duration=attendanceDuration(a,m,now);
 return <span className="att-times">
  {a.checked_in_at&&<span>Arrived <strong>{recordTime(a.checked_in_at,m)}</strong></span>}
  {a.left_at&&<span>Left <strong>{recordTime(a.left_at,m)}</strong></span>}
  {duration&&<span>{a.left_at?'Duration:':'Here for'} <strong>{duration}</strong></span>}
  {a.checked_in_at&&!a.left_at&&(now>=Date.parse(m.ends_at)||m.status==='finalized')&&<span>Departure not recorded · duration unavailable</span>}
 </span>;
}
// Keep confirmation in the page: embedded browsers can suppress native confirm().
function CheckoutControl({ meetingId, allowed, run }: { meetingId: string; allowed: boolean; run: Run }) {
 const [confirming,setConfirming]=useState(false);
 const [pending,setPending]=useState(false);
 const [recorded,setRecorded]=useState(false);
 const submitting=useRef(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const confirmButton=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(confirming)confirmButton.current?.focus();},[confirming]);
 function cancel(){setConfirming(false);trigger.current?.focus();}
 async function submit(){
  if(submitting.current||!allowed)return;
  submitting.current=true;setPending(true);
  try {
   await run(async()=>{
    const result=await rpc('team_attendance_check_out',{meeting_id:meetingId});
    // A slow/failed refresh must not hide a successful server acknowledgment.
    setRecorded(true);
    return result;
   },'Check-out recorded');
  } finally {submitting.current=false;setPending(false);}
 }
 if(!allowed&&!pending&&!recorded)return null;
 if(recorded)return <p role="status">Check-out recorded. {pending?'Refreshing attendance…':'Refresh attendance to see your departure time.'}</p>;
 return <div className="att-checkout-control">
  <button type="button" ref={trigger} className="att-checkout" aria-expanded={confirming} disabled={pending||!allowed} onClick={()=>setConfirming(true)}>Check out</button>
  {confirming&&<div role="group" aria-label="Confirm check-out" className="att-checkout-confirm" onKeyDown={e=>{if(e.key==='Escape'&&!pending){e.preventDefault();e.stopPropagation();cancel();}}}>
   <p>Check out now? Leaving before the scheduled end records Left Early. It does not submit an excuse request.</p>
   <div className="att-inline">
    <button type="button" ref={confirmButton} disabled={pending||!allowed} onClick={()=>void submit()}>{pending?'Checking out…':'Confirm check-out'}</button>
    <button type="button" className="att-secondary" disabled={pending} onClick={cancel}>Cancel check-out</button>
   </div>
   {pending&&<p role="status">Recording your departure…</p>}
  </div>}
 </div>;
}
function Student({ data, id, run, presenceOnly=false, selfCheckIn=false, meetingCode }: { data: Data; id: string; run: Run; presenceOnly?: boolean; selfCheckIn?:boolean; meetingCode?:string }) {
 const [now,setNow]=useState(Date.now());
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const [history,setHistory]=useState<History[]|null>(null);
 return <>
 {!data.meetings.length&&<p className="att-panel">No meetings yet. Your scheduled meetings will appear here.</p>}
 {data.meetings.map(m=>{
  const a=data.attendance.find(a=>a.meeting_id===m.id&&a.student_id===id);if(!a)return m.meeting_type==='stem_outreach'?<article className="att-panel" key={m.id}><MeetingHeader meeting={m} now={now}/><p>Ask leadership to sync your event roster before checking in. STEM outreach is optional and has no attendance notices.</p></article>:null;
  const required=data.snapshots.find(s=>s.meeting_id===m.id&&s.student_id===id)?.required;
  const ended=now>=Date.parse(m.ends_at)||m.status==='finalized';
  const checkedIn=!!a.checked_in_at&&!a.left_at&&['present','late'].includes(a.physical_status);
  const checkInOpen=m.status==='open'&&m.check_in_open&&!!m.code_expires_at&&now<Date.parse(m.code_expires_at)&&now>=Date.parse(m.starts_at)-1800000&&!ended;
  const canCheckOut=checkoutAllowed(a,m,now);
  return <article className="att-panel att-student-meeting" key={m.id}>
   {selfCheckIn?<h3>My attendance</h3>:<MeetingHeader meeting={m} now={now}/>}
   <p className="att-expectation">{a.review_status==='not_required'?"You are not required at this meeting":a.review_status==='excused'?"Your attendance request is excused":required?"You're expected at this meeting":"Attendance is optional"}</p>
   <section className="att-presence" aria-label="Your attendance">
    <h4>{a.left_at?'Checked out':checkedIn&&!ended?"You're checked in":ended?'Your attendance':'Check in when you arrive'}</h4>
    <Status attendance={a}/><AttendanceTimes a={a} m={m} now={now}/>
    {checkInOpen&&!a.checked_in_at&&a.physical_status==='pending'&&<form className="att-inline" onSubmit={e=>{const f=fields(e);void run(()=>rpc('team_attendance_check_in',{meeting_id:m.id,code:meetingCode || text(f,'code')}),checkInSuccessMessage);}}>
     <label hidden={!!meetingCode}>6-digit meeting code<input name="code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} minLength={6} autoComplete="off" required={!meetingCode}/></label><button>{selfCheckIn?"Check myself in":"Check in"}</button>
    </form>}
    {!ended&&!checkedIn&&!a.left_at&&!checkInOpen&&<p className="att-muted">{now<Date.parse(m.starts_at)-1800000?`Leadership can open check-in from ${time(new Date(Date.parse(m.starts_at)-1800000).toISOString())}.`:'Check-in is not open. Ask leadership for a current code.'}</p>}
    {canCheckOut&&ended&&<p className="att-muted">Check out when you leave. Check-out remains available until {time(new Date(Date.parse(m.ends_at)+30*60_000).toISOString())}, including after attendance is completed.</p>}
    {a.checked_in_at&&!a.left_at&&<CheckoutControl meetingId={m.id} allowed={canCheckOut} run={run}/>}
   </section>
   {!presenceOnly&&<>
   {a.notice_at&&<section className="att-request-summary"><h4>{a.notice_type==='late'?'Late arrival':a.notice_type==='early'?'Early departure':'Absence'} requested · {a.review_status==='pending'?'Pending':label(a.review_status)}</h4><p>{noticeTiming(a,m)} · Submitted {Math.abs((Date.parse(m.starts_at)-Date.parse(a.notice_at))/3600000).toFixed(1)} hours {Date.parse(a.notice_at)<=Date.parse(m.starts_at)?'before the meeting':'after start'}</p>{a.expected_at&&<p>Expected {a.notice_type==='early'?'departure':'arrival'}: {time(a.expected_at)}</p>}<p className="att-request-reason">{a.notice_reason}</p>{a.review_reason&&<p>Leadership review: {a.review_reason}</p>}</section>}
   {m.meeting_type!=='stem_outreach'&&<NoticeForm key={`${a.id}-${a.version}`} a={a} meeting={m} run={run}/>}
   <details className="att-meeting-tools"><summary>{m.meeting_type==='stem_outreach'?'History':'History & attendance notices'}</summary>{m.meeting_type!=='stem_outreach'&&<StrikeList data={data} attendance={a}/>}<button className="att-secondary" onClick={()=>void run(async()=>setHistory((await loadHistory(m.id,id)).filter(h=>h.student_id===id)),'History loaded')}>View my history · {m.title}</button></details></>}
  </article>;
 })}{history&&<HistoryList members={data.members} history={history}/>}</>;
}
function MeetingHeader({meeting:m,now=Date.now()}:{meeting:Meeting;now?:number}) {
 return <><div className="att-toolbar"><h3>{m.title}</h3><span className={`att-badge ${m.status}`}>{meetingState(m,now)}</span></div><p className="att-meeting-time">{meetingTime(m)}</p></>;
}
function Status({ attendance: a }: { attendance: Attendance }) {
  return (
    <>
      <span className={`att-badge ${a.physical_status}`}>
        {a.physical_status === "pending" ? "Not checked in" : a.physical_status === "left_early" ? "Left early" : label(a.physical_status)}
      </span>
      {a.review_status !== "none" && (
        <>
          {" "}
          <span className={`att-badge ${a.review_status}`}>
            {a.review_status === "pending"
              ? "Excuse review pending"
              : label(a.review_status)}
          </span>
        </>
      )}
    </>
  );
}
function Management({data,run,selected,selfId,busy}:{data:Data;run:Run;selected:string;selfId?:string;busy:boolean}) {
 const [editing,setEditing]=useState(false);
 const finalizing=useRef(false);
 const [code,setCode]=useState<{meetingId:string;code:string;expires:string}|null>(null);
 const [history,setHistory]=useState<History[]|null>(null),[rosterFilter,setRosterFilter]=useState('all'),[now,setNow]=useState(Date.now());
 useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[]);
 const m=data.meetings.find(m=>m.id===selected);
 // A season phase is separate from the optional audience. Never turn a
 // recurring shift-managed meeting into a hand-picked roster.
 const eligibleForPhase=!!m&&!!data.policy?.can_manage_meetings&&m.meeting_type==='other'&&m.requirement==='optional'&&m.status!=='finalized'&&Date.parse(m.starts_at)>now&&new Date(mountainDate(new Date(m.starts_at))+'T00:00:00Z').getUTCDay()!==0;
 const phaseKey=eligibleForPhase&&m?m.id+'|'+m.starts_at:'';
 const [phaseResult,setPhaseResult]=useState<{key:string;phase:'build'|'competition'|null|'unknown'}|null>(null);
 useEffect(()=>{
  if(!phaseKey||!m)return;
  let active=true;
  const id=m.id,week=currentWeek(new Date(m.starts_at));
  void rpc('team_attendance_season_plan_sessions',{week}).then(result=>{
   const session=Array.isArray(result)?result.find(x=>x.id===id):undefined;
   const phase=session&&(session.phase==='build'||session.phase==='competition'||session.phase===null)?session.phase:'unknown';
   if(active)setPhaseResult({key:phaseKey,phase});
  }).catch(()=>{if(active)setPhaseResult({key:phaseKey,phase:'unknown'});});
  return()=>{active=false;};
 },[phaseKey]);
 const phase=phaseKey?(phaseResult?.key===phaseKey?phaseResult.phase:'loading'):null;
 if(!m)return null;
 const records=data.attendance.filter(a=>a.meeting_id===m.id);
 const required=new Set(data.snapshots.filter(s=>s.meeting_id===m.id&&s.required).map(s=>s.student_id));
 const here=(a:Attendance)=>['present','late'].includes(a.physical_status)&&!a.left_at;
 const missing=(a:Attendance)=>required.has(a.student_id)&&['pending','absent'].includes(a.physical_status)&&!['excused','not_required'].includes(a.review_status);
 const attention=(a:Attendance)=>a.review_status==='pending'||(now>=Date.parse(m.starts_at)&&m.status!=='finalized'&&missing(a))||(a.physical_status==='left_early'&&!a.left_at);
 const needs=records.filter(attention);
 const {ended,complete,canOpen,open,canClose}=checkInControls(m,now);
 const absencePreview=automaticAbsenceStrikePreview(data,m);
 const finalize=()=>{
  if(busy||finalizing.current||!window.confirm((m.meeting_type==='stem_outreach'?'Complete STEM outreach attendance? No attendance notices will be assigned.':automaticAbsenceFinalizationConfirmation(absencePreview.additions.length,absencePreview.pendingRequests.length))+checkoutCompletionWarning(records)))return;
  finalizing.current=true;
  void run(()=>manage('finalize',{meeting_id:m.id,version:m.version,
   automatic_absence_strike_count:absencePreview.additions.length,
   automatic_absence_strike_attendance_ids:absencePreview.additions.map(a=>a.id).sort(),
  }),'Attendance complete').finally(()=>{finalizing.current=false;});
 };
 const closeCheckIn=()=>void run(async()=>{await manage('close',{meeting_id:m.id,version:m.version});setCode(null);},'Check-in closed');
 const openCode=()=>void run(async()=>{const r=await manage('open',{meeting_id:m.id,version:m.version});setCode({meetingId:m.id,code:r.code,expires:r.expires_at});},'Temporary code opened');
 const visible=records.filter(a=>rosterFilter==='all'||(rosterFilter==='here'?here(a):rosterFilter==='out'?!!a.left_at:rosterFilter==='pending'?missing(a):rosterFilter==='notice'?!!a.notice_at:rosterFilter==='attention'?attention(a):rosterFilter==='excused'?a.review_status==='excused':a.physical_status===rosterFilter));
 return <>
  <div className="att-panel att-meeting-overview"><MeetingHeader meeting={m} now={now}/>
   <p className="att-roster-counts">{required.size} {phase==='build'||phase==='competition'?'required':'expected'} · {records.filter(a=>ended?['present','late','left_early'].includes(a.physical_status):here(a)).length} {ended?'attended':'here'} · {records.filter(a=>!!a.left_at).length} checked out · {records.filter(missing).length} {complete?'absent':'not checked in'} · {records.filter(a=>a.review_status==='excused').length} excused</p>
   {(phase==='build'||phase==='competition')&&<div className="att-attention"><strong>Shift-managed · {phase==='build'?'Build':'Competition'} season</strong><p>Required participants are assigned from approved student shift schedules. {records.length} on the check-in roster. {required.size===0?'No students are currently required for this date. ':''}Students with an off day may still attend and check in. <a href="#attendance/shift-schedule">Manage shift schedules →</a></p></div>}
   {phase==='unknown'&&<p className="att-muted">Shift management status could not be verified. Only the title can be edited safely.</p>}
   <div className="att-toolbar">
    {data.policy?.can_manage_meetings&&!editing&&!complete&&now<Date.parse(m.starts_at)&&<button className="att-secondary" onClick={()=>setEditing(true)}>Edit meeting</button>}
    {data.policy?.can_manage_meetings&&canOpen&&!open&&m.status!=='closed'&&<button onClick={openCode}>Open check-in</button>}
    {data.policy?.can_manage_meetings&&canClose&&<button className="att-secondary" onClick={closeCheckIn}>Close check-in</button>}
    {!complete&&ended&&<button className="att-secondary" onClick={()=>{setRosterFilter(needs.length?'attention':'all');document.getElementById('live-roster-heading')?.scrollIntoView({block:'nearest'});}}>Review attendance</button>}
    {data.policy?.can_manage_meetings&&m.status==='closed'&&ended&&<button onClick={finalize}>Complete attendance</button>}
   </div>
   {data.policy?.can_manage_meetings&&now<Date.parse(m.starts_at)&&<FamilyPublication key={m.id} meeting={m}/>}
   {editing&&data.policy?.can_manage_meetings&&<MeetingEditor meeting={m} shiftProtected={phase!==null} phase={phase} data={data} busy={busy} run={run} onCancel={()=>setEditing(false)} onSaved={scheduleChanged=>{setEditing(false);if(scheduleChanged)setCode(null);}}/>}
   {code&&code.meetingId===m.id&&open&&now<Date.parse(code.expires)&&<div className="att-code">Meeting code: <strong>{code.code}</strong><small>Expires {time(code.expires)}. Share only with attendees.</small><button className="att-secondary" onClick={()=>void run(()=>navigator.clipboard.writeText(code.code),'Check-in code copied')}>Copy check-in code</button></div>}
   {open&&!code&&<p className="att-muted">Check-in open. Rotate the code in Meeting controls to show a new one.</p>}
   {ended&&!complete&&<p className="att-muted">Review requests and missing check-ins, then {m.status==='closed'?'complete attendance.':'close check-in to complete attendance.'}</p>}
   {data.policy?.can_manage_meetings&&ended&&!complete&&<><AutomaticAbsencePreview data={data} meeting={m}/><button className="att-secondary" onClick={()=>void run(async()=>{},'Attendance preview refreshed')}>Refresh attendance preview</button></>}
   {!ended&&!open&&<p className="att-muted">Check-in can open 30 minutes before start. Codes last up to 30 minutes.</p>}
   <details className="att-meeting-tools"><summary>Meeting controls</summary><div className="att-toolbar">{data.policy?.can_manage_meetings&&canOpen&&m.status==='closed'&&<button className="att-secondary" onClick={openCode}>Reopen check-in</button>}{data.policy?.can_manage_meetings&&canOpen&&open&&<button className="att-secondary" onClick={openCode}>Rotate check-in code</button>}<button className="att-secondary" onClick={()=>void run(async()=>setHistory(await loadHistory(m.id)),'History loaded')}>View audit history</button></div><p className="att-muted">5-minute check-in grace period. Rotating invalidates the previous code.</p></details>
  </div>
  {selfId && records.some(a=>a.student_id===selfId) && <Student data={{...data,meetings:[m]}} id={selfId} run={run} selfCheckIn meetingCode={code?.meetingId===m.id&&now<Date.parse(code.expires)?code.code:undefined}/>}
  {needs.length>0&&<section className="att-attention" aria-label="Needs attention"><h3>Needs attention</h3><p>{needs.length} {needs.length===1?'record needs':'records need'} review{records.some(a=>a.review_status==='pending')?' · Attendance requests awaiting a decision':''}.</p><div className="att-toolbar"><button className="att-secondary" onClick={()=>setRosterFilter('attention')}>Review {needs.length} {needs.length===1?'record':'records'}</button>{records.some(a=>a.review_status==='pending')&&<a href="#attendance/notices">Review attendance requests →</a>}</div></section>}
  <div className="att-roster-heading"><h3 id="live-roster-heading">{ended?'Attendance roster':'Live roster'}</h3><div className="att-roster-filters" role="group" aria-label="Live roster filter">{[['all','All'],['here','Here'],['out','Checked out'],['pending','Not checked in'],['notice','Requests']].map(([value,title])=><button key={value} className="att-secondary" aria-pressed={rosterFilter===value} onClick={()=>setRosterFilter(value)}>{title}</button>)}</div></div>
  {rosterFilter==='attention'&&<p className="att-muted">Showing records needing attention. Choose All to return to the full roster.</p>}
  {!visible.length&&<p className="att-empty">{records.length?'No students match this view.':(phase==='build'||phase==='competition')?'No attendance records are currently displayed. Eligible students can still check in once their roster entry is synced.':'No students on this meeting roster.'}</p>}
  {visible.map(a=><details className="att-record" key={a.id}><summary><strong>{data.members.find(s=>s.student_id===a.student_id)?.display_name??"Team member"}</strong><span>{a.left_at?'Checked out':here(a)?'Checked in':a.physical_status==='pending'?'Not checked in':label(a.physical_status)}{a.physical_status==='left_early'&&' · Left early'}{a.review_status!=='none'&&<> · {a.review_status==='pending'?'Request pending':label(a.review_status)}</>}{a.notice_type==='early'&&a.expected_at&&!a.left_at&&<> · Leaving early at {time(a.expected_at)}</>}<AttendanceTimes a={a} m={m} now={now}/></span></summary><AttendanceEditor key={`${a.id}-${a.version}`} a={a} meeting={m} data={data} run={run}/></details>)}
  {history&&<HistoryList members={data.members} history={history}/>}</>;
}
function MemberForm({ member: m, run }: { member: Member; run: Run }) {
  const values = { member_status: m.member_status, team_area: m.team_area };
  const [base, setBase] = useState(values);
  const [draft, setDraft] = useState(values);
  const [saved, setSaved] = useState(false);
  const savedAgainst = useRef<Member | null>(null);
  const changed = base.member_status !== m.member_status || base.team_area !== m.team_area;
  // Keep an acknowledged save locked until the refreshed roster confirms it.
  // A failed refresh must not invite another write from stale values.
  useEffect(() => {
    if (saved && m !== savedAgainst.current) {
      const refreshed = { member_status: m.member_status, team_area: m.team_area };
      setBase(refreshed); setDraft(refreshed); setSaved(false);
    }
  }, [saved, m]);
  const unchanged = draft.member_status === base.member_status && draft.team_area === base.team_area;
  return (
    <form className="att-member" onSubmit={e => {
      e.preventDefault();
      if (changed || saved || unchanged) return;
      const next = { ...draft, team_area: draft.team_area.trim() };
      void run(async () => {
        await manage("member", { student_id: m.student_id, ...next });
        savedAgainst.current = m;
        setSaved(true);
      }, "Member saved");
    }}>
      <strong>{m.display_name}</strong>
      {changed && !saved && <p role="alert">Member details changed. Your draft is kept. Reload the latest member before saving.</p>}
      {changed && !saved && <button type="button" onClick={() => { setBase(values); setDraft(values); }}>Reload latest member</button>}
      {saved && <p role="status">Member saved. Refresh attendance to verify the updated roster before making further changes.</p>}
      <label>
        Member status
        <select name="status" value={draft.member_status} disabled={!!saved} onChange={e => setDraft({ ...draft, member_status: e.target.value as Member["member_status"] })}>
          {["prospective", "registered", "inactive"].map(s => <option key={s} value={s}>{label(s)}</option>)}
        </select>
      </label>
      <label>
        Team area
        <input name="area" maxLength={100} value={draft.team_area} disabled={!!saved} onChange={e => setDraft({ ...draft, team_area: e.target.value })}/>
      </label>
      <button disabled={changed || !!saved || unchanged}>Save member</button>
    </form>
  );
}
function MeetingForm({
  members,
  run,
  date,
  onCreated,
}: {
  members: Member[];
  run: Run;
  date: Date;
  onCreated: () => void;
}) {
  const [requirement, setRequirement] = useState("active");
  const [repeat, setRepeat] = useState<Repeat>("none");
  const [preview, setPreview] = useState("");
  const [preset, setPreset] = useState("Offseason"),
    [title, setTitle] = useState("Offseason meeting"),
    [type, setType] = useState("offseason");
  const end = new Date(date);
  end.setHours(end.getHours() + 3);
  return (
    <form
      className="att-form"
      onChange={() => setPreview("")}
      onSubmit={(e) => {
        const f = fields(e);
        const form = e.currentTarget;
        void run(async () => {
          if (Date.parse(text(f, "end")) <= Date.parse(text(f, "start")))
            throw new Error("End time must be after start time.");
          if (requirement === "areas" && !f.getAll("areas").length)
            throw new Error("Select at least one required area.");
          if (requirement === "selected" && !f.getAll("students").length)
            throw new Error("Select at least one required student.");
          const base = {
            title: text(f, "title"),
            meeting_type: text(f, "type"),
            starts_at: new Date(text(f, "start")).toISOString(),
            ends_at: new Date(text(f, "end")).toISOString(),
            late_minutes: 5,
            requirement: type==='stem_outreach'?'optional':requirement,
            areas: f.getAll("areas"),
            selected_students: f.getAll("students"),
          };
          const dates = occurrences(
            text(f, "start"),
            text(f, "end"),
            repeat,
            text(f, "until"),
            Number(f.get("interval") || 1),
            f.getAll("weekday").map(Number),
          );
          if (repeat === "none") await manage("create", base);
          else
            await rpc("team_attendance_create_batch", {
              meetings: dates.map((d) => ({ ...base, ...d })),
            });
          form.reset();
          onCreated();
        }, "Meeting created");
      }}
    >
      <div className="att-presets" role="group" aria-label="Meeting presets">
        {[
          "Offseason",
          "Preseason",
          "Build Meeting",
          "Competition",
          "Optional",
          "STEM Outreach",
        ].map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={preset === name}
            className={preset === name ? "" : "att-secondary"}
            onClick={() => {
              setPreset(name);
              setTitle(
                name === "Offseason" || name === "Preseason"
                  ? `${name} meeting`
                  : name,
              );
              setType(
                name === "Offseason"
                  ? "offseason"
                  : name === "Preseason"
                    ? "preseason"
                    : name === "STEM Outreach" ? "stem_outreach" : "other",
              );
              setRequirement(["Optional","STEM Outreach"].includes(name) ? "optional" : "active");
            }}
          >
            {name}
          </button>
        ))}
      </div>
      <label>
        Title
        <input
          name="title"
          maxLength={150}
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <div className="att-grid">
        <label>
          Start (your local time)
          <input
            name="start"
            type="datetime-local"
            defaultValue={localTime(date.toISOString())}
            required
          />
        </label>
        <label>
          End (your local time)
          <input
            name="end"
            type="datetime-local"
            defaultValue={localTime(end.toISOString())}
            required
          />
        </label>
      </div>
      <label>
        Repeat
        <select
          aria-label="Repeat"
          value={repeat}
          onChange={(e) => setRepeat(e.target.value as Repeat)}
        >
          <option value="none">Does not repeat</option>
          <option value="weekly">Weekly</option>
          <option value="custom">Custom recurrence</option>
        </select>
      </label>
      {repeat !== "none" && (
        <div className="att-panel att-form">
          <p>
            Use the start/end fields above for the first date and daily times.
            Each occurrence is a separate meeting with its own required roster.
          </p>
          <label>
            Repeat through (end date)
            <input type="date" name="until" required />
          </label>
          {repeat === "custom" && (
            <>
              <label>
                Repeat every N weeks
                <input
                  type="number"
                  name="interval"
                  min="1"
                  max="12"
                  defaultValue="1"
                  required
                />
              </label>
              <fieldset>
                <legend>Weekdays</legend>
                {[
                  "Sunday",
                  "Monday",
                  "Tuesday",
                  "Wednesday",
                  "Thursday",
                  "Friday",
                  "Saturday",
                ].map((day, index) => (
                  <label className="att-check" key={day}>
                    <input
                      type="checkbox"
                      name="weekday"
                      value={index}
                      defaultChecked={date.getDay() === index}
                    />
                    {day}
                  </label>
                ))}
              </fieldset>
            </>
          )}
          <button
            type="button"
            className="att-secondary"
            onClick={(e) => {
              const f = new FormData(e.currentTarget.form!);
              try {
                const dates = occurrences(
                  text(f, "start"),
                  text(f, "end"),
                  repeat,
                  text(f, "until"),
                  Number(f.get("interval") || 1),
                  f.getAll("weekday").map(Number),
                );
                setPreview(
                  `${dates.length} meetings: ${dates.map((d) => new Date(d.starts_at).toLocaleDateString()).join(", ")}`,
                );
              } catch (error) {
                setPreview(errorText(error));
              }
            }}
          >
            Preview meetings
          </button>
          {preview && <p role="status">{preview}</p>}
          <small>
            Maximum 52 meetings and one year per creation. All meetings are
            saved together or none are saved.
          </small>
        </div>
      )}
      <label>
        Required attendance
        <select
          aria-label="Required attendance"
          value={requirement}
          disabled={type==='stem_outreach'}
          onChange={(e) => setRequirement(e.target.value)}
        >
          <option value="active">All active students</option>
          <option value="registered">Registered students only</option>
          <option value="areas">Registered students in selected areas</option>
          <option value="selected">
            Selected students (including prospective)
          </option>
          <option value="optional">Optional meeting</option>
        </select>
      </label>
      {requirement === "areas" && (
        <fieldset>
          <legend>Required areas</legend>
          {!members.some((m) => m.team_area) && (
            <p>Add team areas in Roster before using this option.</p>
          )}
          {[...new Set(members.map((m) => m.team_area).filter(Boolean))].map(
            (area) => (
              <label className="att-check" key={area}>
                <input type="checkbox" name="areas" value={area} />
                {area}
              </label>
            ),
          )}
        </fieldset>
      )}
      {requirement === "selected" && (
        <fieldset>
          <legend>Required students</legend>
          {members
            .filter((m) => m.member_status !== "inactive")
            .map((m) => (
              <label className="att-check" key={m.student_id}>
                <input type="checkbox" name="students" value={m.student_id} />
                {m.display_name} · {label(m.member_status)}
              </label>
            ))}
        </fieldset>
      )}
      <details>
        <summary>Meeting type · 5-minute arrival grace</summary>
        <div className="att-grid">
          {" "}
          <label>
            Meeting type
            <select
              name="type"
              value={type}
              onChange={(e) => {setType(e.target.value);if(e.target.value==='stem_outreach')setRequirement('optional');}}
            >
              <option value="offseason">Offseason</option>
              <option value="preseason">Preseason</option>
              <option value="other">Other</option>
              <option value="stem_outreach">STEM outreach · optional, no attendance notices</option>
            </select>
          </label>

        </div>
      </details>
      <p className="att-muted">
        Times use your local time zone. The student list is saved when you create the meeting.
      </p>
      {type==='stem_outreach'&&<p>Visible on everyone’s Attendance calendar. Check-in and checkout track outreach hours. No required-attendance penalty or attendance notices.</p>}
      <button>Create meeting</button>
    </form>
  );
}
function RequestReview({a,meeting,data,run}:{a:Attendance;meeting:Meeting;data:Data;run:Run}) {
 const denial=automaticAbsenceCorrection(data,meeting,{...a,review_status:'denied'});
 const excuse=automaticAbsenceCorrection(data,meeting,{...a,review_status:'excused'});
 return <form className="att-quick-review" onSubmit={e=>{
  e.preventDefault();const form=e.currentTarget;const decision=(e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement|null;
  if(!decision || !["excused","denied"].includes(decision.value))return;
  const explanation=String(new FormData(form).get("explanation")||"").trim();
  void run(()=>manage("attendance",{meeting_id:meeting.id,attendance_id:a.id,version:a.version,review_status:decision.value,left_at:a.left_at,explanation}),"Request reviewed");
 }}><p>Check the excused reasons in Attendance Policy. Family events and school-sponsored activities may require confirmation when appropriate. Educational needs require mentor review and communication. Mental health days follow the policy’s honor system; private medical information and detailed explanations are not required for consideration.</p>
 {denial.additions>0&&<p className="att-attention">Denying this request will assign 1 automatic Unexcused Absence attendance notice for this completed meeting.</p>}
 {excuse.rescissions>0&&<p className="att-attention">Excusing this request will rescind {excuse.rescissions} automatic absence {excuse.rescissions===1?'attendance notice':'attendance notices'}.</p>}
 <label>Review reason<textarea name="explanation" required maxLength={2000} rows={2} placeholder="Briefly explain the decision"/></label><div className="att-toolbar"><button value="excused">Excuse</button><button className="att-secondary" value="denied">Deny</button></div></form>;
}
function AttendanceEditor({
  a,
  meeting: m,
  data,
  run,
}: {
  a: Attendance;
  meeting: Meeting;
  data: Data;
  run: Run;
}) {
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [physical, setPhysical] = useState(a.physical_status);
  const [review, setReview] = useState(a.review_status);
  const automaticChange=automaticAbsenceCorrection(data,m,{...a,
    physical_status:data.policy?.can_manage_meetings?physical:a.physical_status,
    review_status:canReview(data,a)?review:a.review_status,
  });
  const member = data.members.find((s) => s.student_id === a.student_id),
    snapshot = data.snapshots.find(
      (s) => s.meeting_id === m.id && s.student_id === a.student_id,
    );
  return (
    <article className="att-panel">
      <div className="att-toolbar">
        <h4>{member?.display_name ?? "Team member"}</h4>
        <Status attendance={a} />
      </div>
      <p>
        {snapshot?.required ? "Required" : "Optional"} ·{" "}
        {label(snapshot?.member_status ?? "prospective")} ·{" "}
        {snapshot?.team_area || "No area"} (at meeting creation)
      </p>

      <p>
        Check-in: {time(a.checked_in_at)} · {noticeTiming(a, m)}
      </p>
      <NoticeDetails a={a} meeting={m} />
      {data.policy?.can_manage_meetings&&m.meeting_type==='stem_outreach'&&<OutreachTimeCorrection key={`${a.id}-${a.version}`} a={a} meeting={m} run={run}/>}
      {data.policy?.can_manage_meetings&&m.meeting_type!=='stem_outreach'&&<DepartureForm a={a} meeting={m} run={run} mayReview={canReview(data,a)} />}
      {a.review_reason && (
        <p>
          Latest review: {a.review_reason} · {time(a.reviewed_at)}
        </p>
      )}
      <div className="att-toolbar">
        {m.meeting_type!=='stem_outreach'&&(data.policy?.can_manage_meetings||canReview(data,a))&&<button
          type="button"
          className="att-secondary"
          onClick={(e) => {
            const d = e.currentTarget
              .closest("article")
              ?.querySelector<HTMLDetailsElement>("[data-review]");
            if (d) {
              d.open = true;
              d.scrollIntoView({ block: "nearest" });
            }
          }}
        >
          Review excuse / correct attendance
        </button>}
        {m.meeting_type!=='stem_outreach'&&canReview(data)&&<button
          type="button"
          className="att-secondary"
          onClick={(e) => {
            const d = e.currentTarget
              .closest("article")
              ?.querySelector<HTMLDetailsElement>("[data-strike]");
            if (d) {
              d.open = true;
              d.scrollIntoView({ block: "nearest" });
            }
          }}
        >
          Add / review attendance notices
        </button>}
      </div>
      {m.meeting_type!=='stem_outreach'&&(data.policy?.can_manage_meetings||canReview(data,a))&&<details data-review>
        <summary>Review / correct attendance</summary>
        <form
          className="att-form"
          onSubmit={(e) => {
            const f = fields(e);
            void run(() =>
              manage("attendance", {
                meeting_id: m.id,
                attendance_id: a.id,
                version: a.version,
                ...(data.policy?.can_manage_meetings?{physical_status: physical}:{}),
                ...(canReview(data,a)?{review_status: text(f, "review")}:{}),
                left_at: data.policy?.can_manage_meetings ? (text(f, "left")
                  ? new Date(text(f, "left")).toISOString()
                  : null) : a.left_at,
                explanation: text(f, "explanation"),
              }),
            );
          }}
        >
          <div className="att-grid">
            {data.policy?.can_manage_meetings&&<label>
              Attendance
              <select
                value={physical}
                onChange={(e) => setPhysical(e.target.value)}
              >
                {["pending", "present", "late", "left_early", "absent"].map(
                  (s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ),
                )}
              </select>
            </label>}
            {canReview(data,a)&&<label>
              Excuse status
              <select name="review" value={review} onChange={e=>setReview(e.target.value)}>
                {["none", "pending", "excused", "denied", "not_required"].map(
                  (s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ),
                )}
              </select>
            </label>}
          </div>
          {data.policy?.can_manage_meetings && physical === "left_early" && (
            <label>
              Left at (your local time)
              <input
                type="datetime-local"
                name="left"
                defaultValue={localTime(a.left_at)}
                required
              />
            </label>
          )}
          <label>
            Review / correction explanation
            <textarea name="explanation" maxLength={2000} required />
          </label>
          {automaticChange.additions>0&&<p className="att-attention">Saving this correction will assign 1 automatic Unexcused Absence attendance notice.</p>}
          {automaticChange.rescissions>0&&<p className="att-attention">Saving this correction will rescind {automaticChange.rescissions} automatic absence {automaticChange.rescissions===1?'attendance notice':'attendance notices'}.</p>}
          <button>Save attendance review</button>
        </form>
      </details>}
      <StrikeList data={data} attendance={a} run={run} />
      {m.meeting_type!=='stem_outreach'&&canReview(data)&&<details data-strike onToggle={e => setNoticeOpen(e.currentTarget.open)}>
        <summary>Assign attendance notice</summary>
        {noticeOpen && <WeeklyNoticeContext data={data} meeting={m} studentIds={[a.student_id]}/>}
        <form
          className="att-form"
          onSubmit={(e) => {
            const f = fields(e);
            const form = e.currentTarget;
            void run(async () => {
              await manage("strike", {
                meeting_id: m.id,
                attendance_id: a.id,
                category: text(f, "category"),
                quantity: Number(f.get("quantity")),
                explanation: text(f, "explanation"),
              });
              form.reset();
            }, "Attendance notice assigned");
          }}
        >
          <div className="att-grid">
            <label>
              Category
              <select name="category">
                {[
                  "Unexcused Absence",
                  "Late Arrival",
                  "Early Departure",
                  "Insufficient Notice",
                  "Other",
                ].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Quantity
              <input
                type="number"
                name="quantity"
                min={1}
                max={10}
                defaultValue={1}
                required
              />
            </label>
          </div>
          <label>
            Explanation
            <textarea name="explanation" maxLength={2000} required />
          </label>
          <button>Assign attendance notice</button>
        </form>
      </details>}
    </article>
  );
}
function StrikeList({
  data,
  attendance: a,
  run,
}: {
  data: Data;
  attendance: Attendance;
  run?: Run;
}) {
  return (
    <div className="att-strikes">
      {data.strikes
        .filter((s) => s.attendance_id === a.id)
        .map((s) => (
          <div key={s.id}>
            <p>
              <strong>
                {s.rescinded_at ? "Rescinded" : `+${s.quantity}`} · {s.category}
              </strong>{" "}
              {s.source === "automatic_absence" && <span className="att-badge">Automatic</span>}{" "}
              — {s.explanation}
              <br />
              <small>
                {s.source === "automatic_absence" ? "Recorded" : "Assigned"} {time(s.assigned_at)} by{" "}
                {data.policy?.people.find(p=>p.id===s.assigned_by)?.name || data.members.find((m) => m.student_id === s.assigned_by)
                  ?.display_name || "Name unavailable"}
              </small>
              {s.rescinded_at && (
                <small>
                  Rescinded {time(s.rescinded_at)}: {s.rescind_reason}
                </small>
              )}
            </p>
            {run && canReview(data) && !s.rescinded_at && (
              <form
                className="att-inline"
                onSubmit={(e) => {
                  const f = fields(e);
                  void run(
                    () =>
                      manage("rescind", {
                        meeting_id: a.meeting_id,
                        attendance_id: a.id,
                        strike_id: s.id,
                        explanation: text(f, "reason"),
                      }),
                    "Attendance notice rescinded",
                  );
                }}
              >
                <label>
                  Rescind / correction reason
                  <input name="reason" maxLength={2000} required />
                </label>
                <button className="att-secondary">Rescind attendance notice</button>
              </form>
            )}
          </div>
        ))}
    </div>
  );
}
function HistoryList({ history, members }: { history: History[]; members: Data["members"] }) {
  return (
    <section className="att-panel">
      <h3>Audit history</h3>
      <p>
        Latest 100 entries. Corrections preserve earlier values. To correct an
        attendance notice, rescind it with a reason and assign a replacement.
      </p>
      {!history.length && <p>No history yet.</p>}
      {history.map((h) => (
        <details key={h.id}>
          <summary>
            {time(h.performed_at)} ·{" "}
            {h.entity === "team_attendance_strikes" ? "Attendance notices" : h.entity.replace("team_", "").replaceAll("_", " ")} · {h.action === "WARNING_PARENT_CONTACT" ? "Member discussion / parent contact" : h.action}
          </summary>
          <p>Changed by {members.find(m=>m.student_id===h.performed_by)?.display_name || "Name unavailable"}</p>
          <pre>
            {JSON.stringify(
              { before: h.before_data, after: h.after_data },
              null,
              2,
            )}
          </pre>
        </details>
      ))}
    </section>
  );
}

function PersonalCallouts({ data, id }: { data: Data; id: string }) {
  const next = [...data.meetings]
    .filter(
      (m) =>
        Date.parse(m.ends_at) > Date.now() &&
        data.snapshots.some(
          (s) => s.meeting_id === m.id && s.student_id === id && s.required,
        ),
    )
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0];
  const pending = data.attendance.filter(
    (a) => a.student_id === id && a.review_status === "pending",
  ).length;
  return (
    <div className="att-panel att-callouts">
      <div>
        <small>Next required meeting</small>
        <strong>
          {next
            ? `${next.title} · ${time(next.starts_at)}`
            : "No upcoming required meeting"}
        </strong>
      </div>
      <a href="#attendance">View meetings / check in →</a>
      <a href="#attendance/notices">{pending} pending attendance requests →</a>
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
  busy,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      className="att-dialog"
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="att-toolbar">
        <h2>{title}</h2>
        <button
          type="button"
          className="att-secondary"
          disabled={busy}
          onClick={onClose}
        >
          Close
        </button>
      </div>
      {busy && <p className="att-progress" role="status">Updating attendance…</p>}
      {children}
    </dialog>
  );
}
function Workspace({
  data,
  profile,
  tab,
  route,
  run,
  busy,
  error,
  message,
}: {
  data: Data;
  profile: Profile;
  tab: string;
  route: string;
  run: Run;
  busy: boolean;
  error: string;
  message: string;
}) {
  const [rosterSync, setRosterSync] = useState("");
  const manager = isManager(profile) || !!data.policy?.can_read_team;
  const canRequestForSelf = canParticipate(profile,data);
  const tabs = manager
    ? ["dashboard", "calendar", "roster", "notices", "strikes", "history", "how-to"]
    : ["calendar", "notices", "strikes", "history", "how-to"];
  const canReadData = canSeeAttendanceData(profile, data);
  if (canReadData) tabs.splice(1, 0, "data");
  const canSubmitShifts = maySubmitShifts(profile, data), canManageShiftMeetings = mayManageShiftMeetings(profile, data);
  if (canSubmitShifts || canManageShiftMeetings) tabs.splice(tabs.indexOf("calendar") + 1, 0, "shift-schedule");
  const canPlanAdultCoverage = profile.active && profile.role === "mentor";
  if (canPlanAdultCoverage) tabs.splice(tabs.indexOf("calendar") + 1, 0, "adult-coverage");
  tabs.splice(tabs.length-1,0,"stem-outreach");
  if (manager && canRequestForSelf) tabs.splice(tabs.indexOf("notices"), 0, "my-requests");
  if (profile.active && ['mentor','admin'].includes(profile.role)) tabs.splice(tabs.length-1,0,'volunteer-hours');
  const linkedMeeting = tab === "meeting";
  const linkedMeetingId = attendanceMeetingId(route);
  const current = linkedMeeting ? "calendar" : tabs.includes(tab) ? tab : manager ? "dashboard" : "calendar";
  const [selected, setSelected] = useState<string | null>(null),
    [creating, setCreating] = useState<Date | null>(null),
    [search, setSearch] = useState("");
  const [historyMeeting, setHistoryMeeting] = useState(""),
    [history, setHistory] = useState<History[] | null>(null);
  const [personalNoticeFilter, setPersonalNoticeFilter] = useState("all");
  const [teamNoticeFilter, setTeamNoticeFilter] = useState("pending");
  useEffect(() => {
    setSelected(null);
    setCreating(null);
    setSearch("");
  }, [route]);
  // Personal participation is independent of leadership/reviewer access. Never
  // use the team review queue as the source for the personal request view.
  const personalData = {
    ...data,
    attendance: data.attendance.filter(a => a.student_id === profile.id),
    snapshots: data.snapshots.filter(s => s.student_id === profile.id),
    strikes: data.strikes.filter(s => s.student_id === profile.id),
    history: data.history.filter(h => h.student_id === profile.id),
  };
  const requestsView = current === "notices" || current === "my-requests";
  const personalRequests = current === "my-requests" || !manager;
  const noticeFilter = personalRequests ? personalNoticeFilter : teamNoticeFilter;
  const setNoticeFilter = personalRequests ? setPersonalNoticeFilter : setTeamNoticeFilter;
  const requestMeetings = data.meetings.filter(m => m.meeting_type!=="stem_outreach" && m.status !== "finalized"
    && Date.parse(m.ends_at) > Date.now()
    && personalData.attendance.some(a => a.meeting_id === m.id))
    .sort((a,b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
  const ownData = manager
    ? data
    : {
        ...data,
        attendance: data.attendance.filter((a) => a.student_id === profile.id),
        strikes: data.strikes.filter((s) => s.student_id === profile.id),
      };
  const currentAttendanceMeetings = data.meetings.filter(m => Date.now()<Date.parse(m.ends_at)+30*60_000 && data.attendance.some(a=>a.meeting_id===m.id&&a.student_id===profile.id&&a.checked_in_at));
  // Resolve only the requested meeting after authenticated, RLS-filtered loading.
  // Never substitute another meeting when a stale, deleted or inaccessible link fails.
  const selectedMeeting = data.meetings.find((m) => m.id === (linkedMeeting ? linkedMeetingId : selected));
  const linkedAvailable = !!selectedMeeting && canRequestForSelf && personalData.attendance.some(a=>a.meeting_id===selectedMeeting.id)
    && ['draft','open','closed','finalized'].includes(selectedMeeting.status);
  const closeMeeting = () => {
    setSelected(null);
    if(linkedMeeting){
      window.history.replaceState(null,'',location.pathname+location.search+'#attendance/calendar');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    }
  };
  const notices = (personalRequests ? personalData : ownData).attendance.filter(
    (a) =>
      (a.notice_at || a.review_status === "pending") &&
      (noticeFilter === "all" || a.review_status === noticeFilter),
  );
  const incidentRows =
    requestsView
      ? notices
      : ownData.attendance.filter((a) =>
          ownData.strikes.some((s) => s.attendance_id === a.id),
        );
  return (
    <>
      <nav className="att-tabs" aria-label="Attendance views">
        {tabs.map((name) => (
          <a
            key={name}
            href={`#attendance/${name}`}
            aria-current={current === name ? "page" : undefined}
          >
            {name === "adult-coverage" ? "Adult coverage" : name === "data" ? "Attendance data" : name === "shift-schedule" ? "Shift schedule" : name === "stem-outreach" ? "STEM outreach hours" : name === "my-requests" ? "My Requests" : name === "volunteer-hours" ? "Volunteer hours" : name === "how-to" ? "How to use Attendance" : name === "strikes" ? "Attendance Notices" : name === "notices" ? (manager ? "Absence & Schedule Requests" : "My Requests") : label(name)}
            {["notices", "my-requests"].includes(name) && (
              <span>
                {
                  (name === "my-requests" ? personalData : ownData).attendance.filter(
                    (a) => a.review_status === "pending",
                  ).length
                }
              </span>
            )}
          </a>
        ))}
      </nav>
      {!["volunteer-hours","stem-outreach","data","shift-schedule","adult-coverage"].includes(current) && <PolicyHelp/>}
      {current === "shift-schedule" && (canSubmitShifts || canManageShiftMeetings) &&
        <ShiftSchedule key={profile.id} profile={profile} data={data} canSubmit={canSubmitShifts} canManage={canManageShiftMeetings}/>}
      {current === "adult-coverage" && canPlanAdultCoverage && <AdultCoverage key={profile.id} meetings={data.meetings}/>}
      {current === "stem-outreach" && <OutreachHours key={profile.id}/>}
      {current === "volunteer-hours" && <VolunteerHours key={profile.id} profile={profile} meetings={data.meetings}/>}
      {current === "how-to" && <AttendanceHowTo canManage={!!data.policy?.can_manage_meetings} canReadTeam={manager} canRequest={canRequestForSelf}/>}
      {current === "data" && canReadData && <AttendanceDataDashboard key={profile.id} data={data} openMeeting={setSelected}/>}
      {current === "dashboard" && manager && <LeadershipDashboard data={data} run={run} openMeeting={setSelected}/>}
      {current === "calendar" && (
        <>
          <div className="att-toolbar att-view-heading">
            <div>
              <h2><CalendarDays size={20} aria-hidden="true"/> Meeting calendar</h2>
              <p className="att-muted">
                {manager
                  ? "Plan meetings. Open check-in. Review each roster."
                  : "Your meetings, check-ins, and attendance record."}
              </p>
            </div>
            {data.policy?.can_manage_meetings && (
              <button
                onClick={() => {
                  const date = new Date();
                  date.setHours(18, 0, 0, 0);
                  setCreating(date);
                }}
              >
                <Plus size={16} aria-hidden="true"/> New meeting
              </button>
            )}
          </div>
          {data.policy?.can_manage_meetings && <details className="att-roster-tools"><summary>Roster tools</summary><button className="att-secondary" disabled={busy} onClick={() => void run(async () => {
            const result = await rpc("team_attendance_sync_future_rosters", {}) as {added:number;promoted:number;skipped:number};
            setRosterSync(`Added ${result.added}; newly required ${result.promoted}; preserved for review ${result.skipped}.`);
          }, "Meeting rosters synced")}>Sync meeting rosters</button><p>Updates upcoming and in-progress All active students and Registered students only meetings until their scheduled end. Closed and finalized meetings are excluded. Existing attendance decisions are preserved.</p>{rosterSync && <p role="status">{rosterSync}</p>}</details>}
          {!manager&&(()=>{const next=[...data.meetings].filter(m=>Date.parse(m.ends_at)>Date.now()&&data.snapshots.some(s=>s.meeting_id===m.id&&s.student_id===profile.id&&s.required)).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at))[0];return next?<section className="att-next-meeting"><div><small>Next required meeting</small><h3>{next.title}</h3><p>{time(next.starts_at)}</p></div><button onClick={()=>setSelected(next.id)}>{data.attendance.some(a=>a.meeting_id===next.id&&a.student_id===profile.id&&a.checked_in_at&&!a.left_at&&['present','late'].includes(a.physical_status))?'View meeting / check out':'View meeting / check in'}</button></section>:<p className="att-muted">No upcoming required meetings. Your other meetings and records are below.</p>;})()}
          {!selectedMeeting && canSubmitShifts && <WeeklyShiftHours key={profile.id} data={data} summary openMeeting={setSelected}/>}
          {!selectedMeeting && canRequestForSelf && currentAttendanceMeetings.length>0 && <section aria-label="Your current attendance"><Student data={{...ownData,meetings:currentAttendanceMeetings}} id={profile.id} run={run} presenceOnly/></section>}
          <MeetingCalendar
            meetings={data.meetings}
            onOpen={setSelected}
            onCreate={data.policy?.can_manage_meetings ? setCreating : undefined}
          />
          {manager && canRequestForSelf && (
            <details className="att-panel">
              <summary>My Attendance</summary>
              <Student data={{...data,meetings:data.meetings.filter(m=>!currentAttendanceMeetings.some(current=>current.id===m.id))}} id={profile.id} run={run} />
            </details>
          )}
        </>
      )}
      {current === "roster" && manager && (
        <>
          <h2>Team roster</h2>
          <p className="att-muted">
            After adding students or changing registration, use Sync meeting rosters for upcoming and in-progress meetings.
            Ended, closed, finalized, custom, area and optional rosters stay unchanged.
          </p>
          <label className="att-select">
            Find a member
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name or team area"
            />
          </label>
          {data.members
            .filter((m) =>
              `${m.display_name} ${m.team_area}`
                .toLowerCase()
                .includes(search.toLowerCase()),
            )
            .map((m) => (
              <details className="att-record" key={m.student_id}>
                <summary>
                  {m.display_name}
                  <span>
                    {label(m.member_status)} · {m.team_area || "No team area"}
                  </span>
                </summary>
                <MemberAttendance data={data} member={m}/>{data.policy?.can_manage_meetings&&<><MemberForm member={m} run={run}/><ParticipantRosterSync key={`${m.student_id}-${m.member_status}`} data={data} member={m} run={run}/></>}
              </details>
            ))}
          {!data.members.filter((m) =>
            `${m.display_name} ${m.team_area}`
              .toLowerCase()
              .includes(search.toLowerCase()),
          ).length && (
            <p className="att-empty">
              {search
                ? "No members match your search."
                : "No active student accounts found."}
            </p>
          )}
        </>
      )}
      {current === "strikes" && <StrikeWorkspace data={ownData} run={run}/> }
      {requestsView && (
        <>
          <h2>{personalRequests ? "My Requests" : "Absence & Schedule Requests"}</h2>
          <p className="att-muted">{personalRequests
            ? "Track your absence, late arrival, and early departure requests here."
            : "Review absences, late arrivals, and early departures. Excuses do not change check-in or check-out times."}</p>
          {personalRequests && canRequestForSelf && <section className="att-panel" aria-label="Submit my attendance request">
            <h3>Report my attendance issue</h3>
            <p>Choose one of your meetings to request an absence, late arrival, or early departure. {requiresMentorReview(data,profile.id) ? "A lead coach must review your request. Program Managers cannot approve their own or another Program Manager’s request." : "Another lead coach or Program Manager must review your request."}</p>
            {requestMeetings.length ? <form className="att-inline" onSubmit={e=>{const f=fields(e);setSelected(text(f,"meeting"));}}>
              <label>Meeting for my request<select name="meeting" required defaultValue="">
                <option value="" disabled>Choose your meeting</option>
                {requestMeetings.map(m=><option key={m.id} value={m.id}>{m.title} · {time(m.starts_at)}</option>)}
              </select></label>
              <button>Report my attendance issue</button>
            </form> : <p>No upcoming or in-progress meetings on your roster. Contact leadership if a meeting is missing or has already ended.</p>}
          </section>}
          <label className="att-select">
              Request status
              <select
                value={noticeFilter}
                onChange={(e) => setNoticeFilter(e.target.value)}
              >
                <option value="pending">Pending review</option>
                <option value="excused">Approved / excused</option>
                <option value="denied">Denied / unexcused</option>
                <option value="all">All requests</option>
              </select>
          </label>
          {!incidentRows.length && <p className="att-empty">You’re all caught up. No requests match this view.</p>}
          {incidentRows.map((a) => {
            const meeting = data.meetings.find((m) => m.id === a.meeting_id);
            return (
              meeting && (
                <article className="att-panel att-request-card" key={a.id}>
                  <div className="att-toolbar">
                    <h3>
                      {!personalRequests
                        ? `${data.members.find((m) => m.student_id === a.student_id)?.display_name ?? "Member"} · `
                        : ""}
                      {meeting.title}
                    </h3>
                    <button
                      className="att-secondary"
                      onClick={() => setSelected(meeting.id)}
                    >
                      Open meeting
                    </button>
                  </div>
                  <>
                      <span className={`att-badge ${a.review_status}`}>{a.review_status === "pending" ? "Pending review" : label(a.review_status)}</span>
                      <p className="att-muted">{time(meeting.starts_at)} · {a.notice_type ? label(a.notice_type) : "Attendance issue"}{a.expected_at && <> · Expected {time(a.expected_at)}</>}</p>
                      <p className="att-request-reason">{a.notice_reason || "Excuse review requested"}</p>
                      <details><summary>Submission details</summary><p>{time(a.notice_at)} · {noticeTiming(a, meeting)}</p></details>
                      {!personalRequests && canReview(data,a) && a.review_status === "pending" && <RequestReview key={`${a.id}-${a.version}`} a={a} meeting={meeting} data={data} run={run} />}
                      {requiresMentorReview(data,a.student_id) && a.review_status === "pending" && <p className="att-muted">Awaiting lead coach review</p>}
                      {a.review_reason && <p>{a.review_reason}</p>}
                      {!personalRequests && manager && (
                        <details>
                          <summary>Attendance corrections &amp; notices</summary>
                          <AttendanceEditor
                            key={`${a.id}-${a.version}`}
                            a={a}
                            meeting={meeting}
                            data={data}
                            run={run}
                          />
                        </details>
                      )}
                  </>
                </article>
              )
            );
          })}
          {personalRequests && (
            <a href="#attendance/calendar">
              Open a meeting to report an attendance issue →
            </a>
          )}
        </>
      )}
      {current === "history" && (
        <>
          <h2>Attendance history</h2>
          <p className="att-muted">
            Select a meeting to see its attendance and attendance notice changes.
          </p>
          <label className="att-select">
            History meeting
            <select
              value={historyMeeting}
              onChange={(e) => {
                setHistoryMeeting(e.target.value);
                setHistory(null);
              }}
            >
              <option value="">Select a meeting</option>
              {data.meetings.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} · {time(m.starts_at)}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={!historyMeeting}
            onClick={() =>
              void run(
                async () => setHistory(await loadHistory(historyMeeting)),
                "History loaded",
              )
            }
          >
            Load history
          </button>
          {history ? (
            <HistoryList members={data.members} history={history} />
          ) : (
            <p className="att-empty">
              History appears here after you select a meeting and load it.
            </p>
          )}
        </>
      )}

      {creating && (
        <Modal
          title="New meeting"
          busy={busy}
          onClose={() => setCreating(null)}
        >
          <>
            {error && (
              <p className="att-error" role="alert">
                {error}
              </p>
            )}
          </>
          <MeetingForm
            members={data.members}
            run={run}
            date={creating}
            onCreated={() => setCreating(null)}
          />
        </Modal>
      )}
      {linkedMeeting && !linkedAvailable && <p className="att-panel" role="alert">This meeting is unavailable or you are not on its attendance roster. <a href="#attendance/calendar">View your calendar</a></p>}
      {selectedMeeting && (!linkedMeeting || linkedAvailable) && (
        <Modal
          title="Meeting details"
          busy={busy}
          onClose={closeMeeting}
        >
          {error && (
            <p className="att-error" role="alert">
              {error}
            </p>
          )}
          {message && <p className="att-success" role="status">{message}</p>}
          <p className="att-muted"><a href="#attendance/how-to">How to use Attendance →</a></p>
          {manager && !personalRequests && !linkedMeeting ? (
            <Management
              key={selectedMeeting.id}
              selected={selectedMeeting.id}
              busy={busy}
              selfId={canRequestForSelf?profile.id:undefined}
              data={data}
              run={run}
            />
          ) : (
            <Student
              key={selectedMeeting.id}
              data={{ ...personalData, meetings: [selectedMeeting] }}
              id={profile.id}
              run={run}
            />
          )}
        </Modal>
      )}
    </>
  );
}

function NoticeDetails({ a, meeting: m }: { a: Attendance; meeting: Meeting }) {
  const lead = a.notice_at
    ? (Date.parse(m.starts_at) - Date.parse(a.notice_at)) / 3600000
    : null;
  return (
    <div className="att-muted">
      {a.notice_at && (
        <>
          <p>
            <strong>
              Attendance request:{" "}
              {a.notice_type === "late"
                ? "Arriving late"
                : a.notice_type === "early"
                  ? "Leaving early"
                  : a.notice_type === "absent"
                    ? "Absent"
                    : "Attendance impact"}
            </strong>
            {a.expected_at && <> · Expected {time(a.expected_at)}</>}
            <br />
            {a.notice_reason}
            <br />
            Submitted {time(a.notice_at)} ·{" "}
            {lead! >= 0
              ? `${lead!.toFixed(1)} hours in advance`
              : `${Math.abs(lead!).toFixed(1)} hours after start`}{" "}
            · {noticeTiming(a, m)}
          </p>
        </>
      )}
      <p>
        Actual check-in: {time(a.checked_in_at)} · Actual departure:{" "}
        {time(a.left_at)}
        <br />
        Excuse status:{" "}
        {a.review_status === "denied"
          ? "Denied / unexcused"
          : label(a.review_status)}
      </p>
    </div>
  );
}
function NoticeForm({
  a,
  meeting: m,
  run,
}: {
  a: Attendance;
  meeting: Meeting;
  run: Run;
}) {
  const active = Date.now() >= Date.parse(m.starts_at);
  const [kind, setKind] = useState<string>(
    active ? "early" : a.notice_type || "absent",
  );
  const noticeKind = active ? "early" : kind;
  const savedExpected = a.notice_type === noticeKind ? a.expected_at : null;
  if (m.status === "finalized" || Date.now() >= Date.parse(m.ends_at))
    return null;
  return (
    <details className="att-report-issue">
      <summary>{a.notice_at ? "Edit request" : "Report attendance issue"}</summary>
      <form
        className="att-form"
        onSubmit={(e) => {
          const f = fields(e);
          void run(
            () =>
              rpc("team_attendance_request", {
                p: {
                  meeting_id: m.id,
                  version: a.version,
                  notice_type: noticeKind,
                  expected_at: noticeKind === "absent" ? null
                    : resolveNoticeTime(text(f, "expected"),m.starts_at,m.ends_at,savedExpected),
                  reason: text(f, "reason"),
                },
              }),
            "Attendance request submitted for leadership review",
          );
        }}
      >
        <p className="att-muted">{active ? "During the meeting, you can request an early departure. For other changes, contact leadership." : "Tell leadership if you will be absent, arrive late, or leave early. If both late arrival and early departure apply, contact leadership."}</p>
        <label>
          How will your attendance be affected?
          <select
            value={active ? "early" : kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {!active && (
              <>
                <option value="absent">I will be absent</option>
                <option value="late">I will arrive late</option>
              </>
            )}
            <option value="early">I need to leave early</option>
          </select>
        </label>
        {(active || kind !== "absent") && (
          <div><label>
            {active || kind === "early"
              ? "Expected departure"
              : "Expected arrival"}
            <input
              key={`${m.id}:${noticeKind}`}
              type="datetime-local"
              name="expected"
              aria-describedby={`att-expected-zone-${a.id}`}
              defaultValue={defaultNoticeTime(m.starts_at,m.ends_at,noticeKind === "early" ? "early" : "late",savedExpected)}
              required
            />
          </label>
          <small id={`att-expected-zone-${a.id}`}>Mountain Time. Change the time to when you expect to arrive or leave.</small></div>
        )}
        <label>
          Reason
          <textarea
            name="reason"
            maxLength={2000}
            defaultValue={a.notice_reason}
            required
          />
        </label>
        <p className="att-muted">
          A lead coach or Program Manager reviews excuses; you cannot approve your own. Report planned absences at least 24 hours ahead. For late arrivals or early departures, give at least 24 hours’ notice whenever possible. Shorter notice requires an approved exception to avoid an attendance notice and is not automatically denied. This does not check you in or out. Updates record a new submission time.
        </p>
        <button>Report an attendance issue</button>
      </form>
    </details>
  );
}
function DepartureForm({
  a,
  meeting: m,
  run,
  mayReview,
}: {
  a: Attendance;
  meeting: Meeting;
  run: Run;
  mayReview: boolean;
}) {
  const [departure, setDeparture] = useState("");
  if (Date.now() < Date.parse(m.starts_at) || m.status === "finalized")
    return null;
  return (
    <details
      onToggle={(e) => {
        if (e.currentTarget.open && !departure)
          setDeparture(localTime(a.left_at || new Date().toISOString()));
      }}
    >
      <summary>Mark left early</summary>
      <form
        className="att-form"
        onSubmit={(e) => {
          const f = fields(e);
          void run(
            () =>
              manage("attendance", {
                meeting_id: m.id,
                attendance_id: a.id,
                version: a.version,
                physical_status: "left_early",
                left_at: new Date(text(f, "departure")).toISOString(),
                ...(mayReview?{review_status: text(f, "decision")}:{}),
                explanation:
                  text(f, "departure_reason").trim() ||
                  "Leadership recorded early departure.",
              }),
            "Early departure recorded",
          );
        }}
      >
        <label>
          Actual departure time
          <input
            name="departure"
            type="datetime-local"
            value={departure}
            onChange={(e) => setDeparture(e.target.value)}
            required
          />
        </label>
        <label>
          Departure reason (optional)
          <textarea name="departure_reason" maxLength={2000} />
        </label>
        {mayReview&&<label>
          Departure excuse decision
          <select name="decision" defaultValue={a.review_status}>
            {["none", "pending", "excused", "denied", "not_required"].map(
              (v) => (
                <option value={v} key={v}>
                  {v === "denied" ? "Denied / unexcused" : label(v)}
                </option>
              ),
            )}
          </select>
        </label>}
        <button>Confirm left early</button>
      </form>
    </details>
  );
}

