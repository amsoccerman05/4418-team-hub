import { useEffect, useState, type FormEvent } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { rpc, type Meeting } from "./service";
import { addWeek, coverageCounts, defaultMentorWeek, editableCoverage, meetingsInWeek, ownAvailability, type Coverage, type MentorAvailability } from "./mentor-week-model";

type Parent = Coverage["parents"][number];
const labels = { confirmed: "Confirmed", tentative: "Tentative", unavailable: "Unavailable", "": "Not set" } as const;
const choices: {value: MentorAvailability; label: string}[] = [
  {value:"confirmed", label:"Going"}, {value:"tentative", label:"Maybe"}, {value:"unavailable", label:"Can't make it"}, {value:"", label:"Not set"},
];
const date = new Intl.DateTimeFormat("en-US", {timeZone:"America/Denver",weekday:"short",month:"short",day:"numeric"});
const time = new Intl.DateTimeFormat("en-US", {timeZone:"America/Denver",hour:"numeric",minute:"2-digit"});
const weekDate = new Intl.DateTimeFormat("en-US", {timeZone:"UTC",month:"short",day:"numeric",year:"numeric"});
const dateLabel = (m: Meeting) => date.format(new Date(m.starts_at));
const sessionTime = (m: Meeting) => `${time.format(new Date(m.starts_at))}–${time.format(new Date(m.ends_at))} MT`;
const loadCoverage = async (id: string) => await rpc("team_attendance_adult_coverage", {meeting:id}) as Coverage;
function weekRange(week: string) {
  const end = new Date(week + "T00:00:00Z"); end.setUTCDate(end.getUTCDate()+6);
  return `${weekDate.format(new Date(week + "T00:00:00Z"))} – ${weekDate.format(end)}`;
}

export function AdultCoverage({meetings}: {meetings: Meeting[]}) {
  const [week,setWeek] = useState(()=>defaultMentorWeek());
  return <section aria-labelledby="adult-coverage-title" className="att-adult-coverage">
    <div className="att-toolbar att-view-heading"><div>
      <h2 id="adult-coverage-title"><CalendarDays size={20} aria-hidden="true"/> Adult coverage</h2>
      <p className="att-muted">Plan your availability each week and see which mentors are coming to every meeting. On weekends, the next Monday–Sunday opens automatically.</p>
      <p className="att-muted">Mentors only. This does not affect student attendance, confirm supervision or school clearance, or log <a href="#attendance/volunteer-hours">volunteer hours</a>.</p>
    </div></div>
    <CoverageWeek key={week} week={week} meetings={meetingsInWeek(meetings,week)} setWeek={setWeek}/>
  </section>;
}

function CoverageWeek({week, meetings, setWeek}: {week:string; meetings:Meeting[]; setWeek:(week:string)=>void}) {
  const [records,setRecords] = useState<Record<string,Coverage|null>>({});
  const [pending,setPending] = useState<Record<string,MentorAvailability>>({});
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const [result,setResult] = useState("");
  const [error,setError] = useState("");
  const [selected,setSelected] = useState("");
  const [view,setView] = useState<"mine"|"dashboard"|"parents">("mine");
  const ids = meetings.map(m=>m.id).join(","); // reload if calendar changes
  const chosen = meetings.find(m=>m.id===selected) ?? meetings.find(m=>editableCoverage(m)) ?? meetings[0];
  const open = meetings.filter(m=>editableCoverage(m));
  const changes = open.filter(m=>records[m.id] && Object.hasOwn(pending,m.id) && pending[m.id]!==ownAvailability(records[m.id]));
  const desired = (id:string) => pending[id] ?? ownAvailability(records[id]);
  const missing = meetings.filter(m=>!records[m.id]);
  const completed = meetings.filter(m=>records[m.id]);
  const noConfirmed = completed.filter(m=>coverageCounts(records[m.id]!).confirmed===0);
  const dirty = Object.keys(pending).filter(id=>!records[id] || pending[id]!==ownAvailability(records[id]));
  const guarded = busy || dirty.length>0;
  useEffect(()=>{
    let cancelled=false;
    setLoading(true); setError("");
    void Promise.allSettled(meetings.map(m=>loadCoverage(m.id))).then(values=>{
      if(cancelled) return;
      const next:Record<string,Coverage|null> = {};
      meetings.forEach((m,i)=>{const v=values[i];next[m.id]=v.status==="fulfilled"?v.value:null;});
      setRecords(next);setLoading(false);
    });
    return ()=>{cancelled=true;};
  },[ids,attempt]);
  function setChoice(id:string, value:MentorAvailability) {
    setResult("");setError("");setPending(prev=>({...prev,[id]:value}));
  }
  async function refreshOne(id:string) {
    try { const data=await loadCoverage(id); setRecords(prev=>({...prev,[id]:data})); return true; }
    catch { setRecords(prev=>({...prev,[id]:null})); return false; }
  }
  async function saveWeek() {
    if(busy || !changes.length) return;
    setBusy(true);setError("");setResult("");
    const submissions = changes.map(m=>({id:m.id, value:desired(m.id), title:`${dateLabel(m)} ${m.title}`}));
    const saved = await Promise.allSettled(submissions.map(s=>rpc("team_attendance_set_mentor_coverage",{meeting:s.id,new_availability:s.value||null})));
    const good = submissions.filter((_,i)=>saved[i].status==="fulfilled");
    const failed = submissions.filter((_,i)=>saved[i].status==="rejected");
    setPending(prev=>{const next={...prev};good.forEach(s=>delete next[s.id]);return next;});
    const refreshed=await Promise.all(submissions.map(s=>refreshOne(s.id)));
    if(good.length) setResult(`Saved availability for ${good.length} meeting${good.length===1?"":"s"}.`);
    if(failed.length) setError(`Couldn't save ${failed.map(s=>s.title).join("; ")}. Your changes are kept for retry.`);
    if(refreshed.some(v=>!v)) setError(prev=>`${prev ? prev+" " : ""}Some meeting statuses couldn't refresh. Retry loading before editing those meetings.`);
    setBusy(false);
  }
  return <>
    <div className="att-panel att-coverage-week-nav">
      <div><p className="att-muted">Week of</p><strong>{weekRange(week)}</strong></div>
      <div className="att-coverage-nav-buttons">
        <button type="button" className="att-secondary" disabled={guarded} aria-label="Previous week" onClick={()=>setWeek(addWeek(week,-1))}><ChevronLeft size={18}/></button>
        <button type="button" className="att-secondary" disabled={guarded} onClick={()=>{const w=defaultMentorWeek();if(w!==week)setWeek(w);else setAttempt(a=>a+1);}}>This planning week</button>
        <button type="button" className="att-secondary" disabled={guarded} aria-label="Next week" onClick={()=>setWeek(addWeek(week,1))}><ChevronRight size={18}/></button>
      </div>
    </div>
    <div className="att-coverage-views" role="group" aria-label="Coverage view">
      {([{value:"mine",label:"My week"},{value:"dashboard",label:"Coverage dashboard"},{value:"parents",label:"Parent volunteers"}] as const).map(v=><button type="button" className="att-secondary" key={v.value} aria-pressed={view===v.value} onClick={()=>setView(v.value)}>{v.label}</button>)}
    </div>
    {view!=="mine"&&dirty.length>0&&<p className="att-muted" role="status">{dirty.length} unsaved in My week. Return there to save or discard.</p>}
    {error && <p className="att-error" role="alert">{error}</p>}
    {result && <p className="att-success" role="status">{result}</p>}
    {loading ? <p role="status">Loading weekly coverage…</p> : !meetings.length ? <div className="att-panel"><h3>No scheduled meetings</h3><p className="att-muted">Choose another week, or add the meeting to the Attendance calendar first.</p></div> : <>
      {missing.length>0 && <div className="att-panel att-toolbar"><p role="alert">Could not load {missing.length} of {meetings.length} meetings. Coverage for those meetings is unknown.</p><button type="button" className="att-secondary" disabled={busy} onClick={()=>setAttempt(v=>v+1)}>Retry loading coverage</button></div>}
      <article className="att-panel" hidden={view!=="mine"} aria-labelledby="my-weekly-availability">
        <div className="att-panel-heading"><h3 id="my-weekly-availability">My weekly availability</h3><span className="att-badge">{open.filter(m=>records[m.id]&&desired(m.id)==="confirmed").length} going</span></div>
        <p className="att-muted">Tap the days you can attend, then save once. Unanswered meetings stay Not set; choose Can't make it if you know you're unavailable.</p>
        {open.length===0 ? <p className="att-muted">No editable meetings remain this week. See saved responses below.</p> : <div className="att-coverage-inputs">
          {open.map(m=><div className="att-coverage-input" key={m.id}>
            <div><strong>{dateLabel(m)}</strong><div>{m.title}</div><small className="att-muted">{sessionTime(m)}</small></div>
            {!records[m.id] ? <span className="att-muted">Status unavailable</span> : <div className="att-coverage-choices" role="group" aria-label={`${dateLabel(m)} ${m.title} availability`}>
              {choices.map(c=><button className="att-secondary" type="button" key={c.value} disabled={busy} aria-pressed={desired(m.id)===c.value} data-availability={c.value||"unset"} onClick={()=>setChoice(m.id,c.value)}>{c.label}</button>)}
            </div>}
          </div>)}
        </div>}
        <div className="att-toolbar att-coverage-actions">
          <button type="button" disabled={busy||!changes.length} onClick={()=>void saveWeek()}>{busy?"Saving…":"Save my week"}</button>
          <button type="button" className="att-secondary" disabled={busy||!open.some(m=>records[m.id]&&desired(m.id)==="")} onClick={()=>{
            setPending(prev=>({...prev,...Object.fromEntries(open.filter(m=>records[m.id]&&desired(m.id)==="").map(m=>[m.id,"unavailable" as const]))}));setResult("");
          }}>Mark unanswered as unavailable</button>
          {dirty.length>0&&<><span role="status">{dirty.length} unsaved</span><button type="button" className="att-secondary" disabled={busy} onClick={()=>setPending({})}>Discard changes</button></>}
        </div>
      </article>
      <article className="att-panel" hidden={view!=="dashboard"} aria-labelledby="weekly-coverage-dashboard">
        <div className="att-panel-heading"><h3 id="weekly-coverage-dashboard">Weekly coverage dashboard</h3><button type="button" aria-label="Refresh coverage" className="att-secondary" disabled={busy} onClick={()=>setAttempt(n=>n+1)}><RefreshCw size={16} aria-hidden="true"/> Refresh</button></div>
        <p className="att-muted">Saved responses only. A missing response is not counted as unavailable. Even confirmed availability is not a supervision clearance.</p>
        <div className="att-coverage-summary">
          <div><small>Meetings scheduled</small><strong>{meetings.length}</strong></div>
          <div><small>At least one confirmed mentor</small><strong>{completed.length-noConfirmed.length}</strong></div>
          <div><small>No confirmed mentor</small><strong>{noConfirmed.length}</strong></div>
          {missing.length>0&&<div><small>Unknown coverage</small><strong>{missing.length}</strong></div>}
        </div>
        <div className="att-coverage-dashboard-grid">
          {meetings.map(m=>{const data=records[m.id];const counts=data&&coverageCounts(data);return <section className="att-coverage-card" key={m.id} aria-label={`${dateLabel(m)} ${m.title} coverage`}>
            <div className="att-coverage-card-title"><div><strong>{dateLabel(m)}</strong><div>{m.title}</div><small className="att-muted">{sessionTime(m)}</small></div>{counts?<span className={`att-coverage-pill ${counts.confirmed?"covered":"uncovered"}`}>{counts.confirmed} confirmed</span>:<span className="att-coverage-pill">Unknown</span>}</div>
            {data&&counts ? <>
              {data.mentors.length ? <ul className="att-coverage-names">{data.mentors.map((mentor,i)=><li key={i}><span>{mentor.name}{mentor.mine?" (you)":""}</span><small className="att-muted">{labels[mentor.availability]}</small></li>)}</ul> : <p className="att-muted">No mentor responses yet.</p>}
              <p className="att-muted">{counts.tentative} tentative · {counts.unavailable} unavailable · {counts.parents} parent volunteer{counts.parents===1?"":"s"} confirmed</p>
            </> : <p className="att-muted">Couldn't load responses.</p>}
          </section>})}
        </div>
      </article>
      {chosen&&<article className="att-panel" hidden={view!=="parents"} aria-labelledby="weekly-parent-volunteers"><h3 id="weekly-parent-volunteers">Parent volunteers</h3><p className="att-muted">Add a parent after coordinating with them. Use their name only. The Hub won’t send them a message.</p>
        <label htmlFor="coverage-meeting">Meeting</label><select id="coverage-meeting" disabled={busy} value={chosen.id} onChange={e=>setSelected(e.target.value)}>{meetings.map(m=><option key={m.id} value={m.id}>{dateLabel(m)} · {m.title} · {sessionTime(m)}</option>)}</select>
        {records[chosen.id] ? <ParentCoverage key={chosen.id} meeting={chosen} data={records[chosen.id]!} busy={busy} setBusy={setBusy} onRefresh={()=>refreshOne(chosen.id)} /> : <p className="att-muted">Parent coverage unavailable. Retry loading coverage above.</p>}
      </article>}
    </>}
  </>;
}

function ParentCoverage({meeting,data,busy,setBusy,onRefresh}:{meeting:Meeting;data:Coverage;busy:boolean;setBusy:(b:boolean)=>void;onRefresh:()=>Promise<boolean>}) {
  const [editing,setEditing]=useState<string|null>(null),[name,setName]=useState(""),[status,setStatus]=useState<Parent["availability"]>("tentative");
  const [error,setError]=useState(""),[result,setResult]=useState("");
  const canEdit=editableCoverage(meeting);
  function reset(){setEditing(null);setName("");setStatus("tentative");}
  async function save(payload:Record<string,unknown>,message:string){
    if(busy||!canEdit) return;
    setBusy(true);setError("");setResult("");
    try{
      await rpc("team_attendance_set_parent_coverage",{meeting:meeting.id,...payload});reset();setResult(message);
      if(!await onRefresh())setError("Saved, but coverage couldn't refresh. Retry loading coverage above.");
    }catch(e){const code=(e as {code?:string})?.code;setError(code==="23505"?"That volunteer is already listed for this meeting.":code==="22023"?"This meeting is no longer open for coverage changes.":"Couldn't save the change. Try again.");}
    finally{setBusy(false);}
  }
  function submit(e:FormEvent){e.preventDefault();if(!name.trim()){setError("Enter the volunteer’s name.");return;}void save({entry:editing,volunteer:name.trim(),new_availability:status},editing?"Volunteer updated.":"Volunteer added.");}
  return <>
    {error&&<p role="alert" className="att-error">{error}</p>}{result&&<p role="status" className="att-success">{result}</p>}
    <p>{data.parents.filter(p=>p.availability==="confirmed").length} with confirmed availability</p>
    {data.parents.length>0&&<ul>{data.parents.map(p=><li key={p.id}>{p.name} · {labels[p.availability]}{" "}{canEdit&&<button type="button" className="att-secondary" disabled={busy} aria-label={`Edit ${p.name}`} onClick={()=>{setEditing(p.id);setName(p.name);setStatus(p.availability)}}>Edit</button>}</li>)}</ul>}
    {canEdit?<form className="att-form" onSubmit={submit}>
      {editing&&<p>Editing volunteer</p>}
      <label>Volunteer name<input required maxLength={80} value={name} disabled={busy} onChange={e=>setName(e.target.value)}/></label>
      <label>Volunteer status<select value={status} disabled={busy} onChange={e=>setStatus(e.target.value as Parent["availability"])}><option value="tentative">Tentative</option><option value="confirmed">Confirmed</option></select></label>
      <button disabled={busy||!name.trim()}>{editing?"Save volunteer":"Add volunteer"}</button>
      {editing&&<><button type="button" className="att-secondary" disabled={busy} onClick={reset}>Cancel editing</button><button type="button" className="att-secondary" disabled={busy} onClick={()=>void save({entry:editing,volunteer:null,new_availability:null},"Volunteer removed.")}>Remove volunteer</button></>}
    </form>:<p className="att-muted">This meeting is closed for coverage changes.</p>}
  </>;
}
