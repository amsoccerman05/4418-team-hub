import {useEffect,useState,type ReactNode} from 'react';
import {ArrowRight,CalendarDays,ClipboardCheck,Wallet,RefreshCw,Megaphone,Package,Wrench} from 'lucide-react';
import {supabase,label} from '../attendance/service';
import {context,type Dashboard} from './service';
import {effectiveDeclarations,kickoffShiftWeek,currentWeek,mountainDate,shiftStartDate,weekLabel,type Declaration} from '../attendance/shift-schedule-model';
import {nextMeetingAction} from './next-meeting';
import {HomeTasks} from './HomeTasks';
import {purchaseNextStep} from './purchase-next-step';
import './dashboard.css';
import {PersonalAttentionPanel} from './PersonalAttention';
import {emptyAssignments,loadingAssignments,fetchPlanningAssignments,fetchRepairAssignments,type PersonalAttention} from './personal-attention';
import {AnnouncementManager,AnnouncementImage} from './Announcements';
const participantRoles=new Set(['student','project_lead','lead','admin_lead']);
type HomeShift={state:'loading'|'error'}|{state:'ready';rows:Declaration[]};
const mountainDateTime=(value:string)=>new Date(value).toLocaleString('en-US',{timeZone:'America/Denver',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
const date=(s:string)=>new Date(s).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
const money=(n:number)=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n);
const errorText=(e:unknown)=>e&&typeof e==='object'&&'message' in e?String(e.message):'Unable to load. Please try again.';
function Card({title,children,href,action,icon}:{title:string;children:ReactNode;href:string;action:string;icon:ReactNode}){return <article className="my-card"><div className="my-card-heading"><span className="my-card-icon" aria-hidden="true">{icon}</span><h3>{title}</h3></div><div className="my-card-body">{children}</div><a className="system-action" href={href}>{action}<ArrowRight size={16} aria-hidden="true"/></a></article>;}
export function My4418({management=false}:{management?:boolean}){
 const [shift,setShift]=useState<HomeShift|null>(null);
 const [assignments,setAssignments]=useState<PersonalAttention>(loadingAssignments);
 const [data,setData]=useState<Dashboard|null>(null),[state,setState]=useState('loading'),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[now,setNow]=useState(Date.now());
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),30000);return()=>clearInterval(t);},[]);
 useEffect(()=>{
  if(!supabase){setState('setup');return;}
  let alive=true,generation=0;let timer:ReturnType<typeof setTimeout>;let assignmentsController:AbortController|undefined;
  const update=(uid?:string)=>{const v=++generation;clearTimeout(timer);assignmentsController?.abort();setAssignments(loadingAssignments());setShift(null);setData(null);setError('');setState(uid?'loading':'signed-out');if(!uid)return;
   timer=setTimeout(()=>{if(alive&&v===generation){generation++;setState('error');setError('Dashboard timed out. Please try again.');}},15000);
   setTimeout(()=>{if(!alive||v!==generation)return;void context(uid).then(d=>{if(alive&&v===generation){setData(d);setState('ready');
     if(!management){
      assignmentsController=new AbortController();
      const signal=AbortSignal.any([assignmentsController.signal,AbortSignal.timeout(15000)]);
      const load=(source:'planning'|'pit',request:Promise<import('./personal-attention').AssignmentList>)=>void request.then(result=>{if(alive&&v===generation)setAssignments(current=>({...current,[source]:{status:'ready',data:result}}));}).catch(()=>{if(alive&&v===generation)setAssignments(current=>({...current,[source]:{...emptyAssignments(),status:'error'}}));});
      if(participantRoles.has(d.role)){
       setShift({state:'loading'});
       void (async()=>{
        try{
         const rows:Declaration[]=[];
         for(let offset=0;;offset+=100){
          const result=await supabase!.from('team_attendance_shift_declarations')
           .select('status,effective_week,kickoff_start,submitted_at,season_session_ids')
           .eq('student_id',uid).gte('effective_week',kickoffShiftWeek)
           .order('submitted_at',{ascending:false}).order('id').range(offset,offset+99).abortSignal(signal);
          if(result.error)throw result.error;
          rows.push(...result.data as Declaration[]);
          if(result.data.length<100)break;
         }
         if(alive&&v===generation)setShift({state:'ready',rows});
        }catch{if(alive&&v===generation)setShift({state:'error'});}
       })();
      }
      load('planning',fetchPlanningAssignments(uid,signal));
      load('pit',fetchRepairAssignments(uid,signal));
     }
    }}).catch(e=>{if(alive&&v===generation){setState(e?.code==='42501'?'denied':'error');setError(errorText(e));}}).finally(()=>{if(v===generation)clearTimeout(timer);});},0);
  };
  timer=setTimeout(()=>{if(alive){generation++;setState('error');setError('Sign-in is taking longer than expected. Try again.');}},15000);
  const sub=supabase.auth.onAuthStateChange((_e,s)=>update(s?.user.id));
  return()=>{alive=false;generation++;clearTimeout(timer);assignmentsController?.abort();sub.data.subscription.unsubscribe();};
 },[refresh,management]);
 const activeAnnouncements=data?.announcements.filter(a=>!a.expires_at||Date.parse(a.expires_at)>now)||[];
 const hour=new Date(now).getHours(),greeting=hour<12?'Good morning':hour<18?'Good afternoon':'Good evening';
 const candidate=data?.next_meeting;
 const meeting=candidate&&(Date.parse(candidate.ends_at)>now||nextMeetingAction(candidate,now).action==='Check out')?candidate:null;
 const meetingAction=meeting?nextMeetingAction(meeting,now):null;
 const today=mountainDate(new Date(now)),week=[currentWeek(new Date(now)),kickoffShiftWeek].sort()[1];
 const declarations=shift?.state==='ready'?shift.rows:[];
 const plans=effectiveDeclarations(declarations,week,today);
 const approved=plans.current??plans.upcoming[0];
 const latest=declarations.find(row=>row.status!=='withdrawn');
 const shiftTitle=shift?.state!=='ready'?'Your shift schedule':latest?.status==='pending'?'Waiting for approval':latest?.status==='changes_requested'?'Schedule changes requested':approved?'Schedule approved':'Set your schedule';
 const required=approved&&meeting?.required&&Date.parse(meeting.starts_at)>=now
  &&mountainDate(new Date(meeting.starts_at))>=shiftStartDate(approved)?meeting:null;
 const actions=data?[
  ...(data.finance.allowed&&data.finance.approvals>0?[{href:'https://finance.frc4418.org/',text:`${data.finance.approvals} purchase orders need your approval`}]:[]),
  ...(data.finance.allowed&&data.finance.school>0?[{href:'https://finance.frc4418.org/',text:`${data.finance.school} purchase orders ready for school`}]:[]),
  ...(data.attention?.requests?[{href:'#attendance/notices',text:`${data.attention.requests} attendance requests to review`}]:[]),
  ...(data.attention?.strike_actions?[{href:'#attendance/strikes',text:`${data.attention.strike_actions} students need an attendance follow-up`}]:[])
 ]:[];
 return <section className={`my-dashboard ${management?'my-management':''}`} aria-labelledby="my-heading"><div className="section-heading my-welcome"><div><h1 id="my-heading">{management?'Announcements':'My 4418'}</h1>{!management&&data?<><h2>{greeting}, {data.name.split(' ')[0]}.</h2><p>Here’s what’s happening with the team.</p></>:<p>{management?'Updates from team leadership.':'Your meetings, requests, and team updates.'}</p>}</div>{!management&&state==='ready'&&<button className="my-refresh" onClick={()=>setRefresh(x=>x+1)}><RefreshCw size={15} aria-hidden="true"/>Refresh</button>}</div>
 {state==='loading'?<p className="my-empty" role="status">Loading My 4418…</p>:state==='setup'?<p className="my-empty">Team connection is not configured yet.</p>:state==='signed-out'?<p className="my-empty"><a href="#">Sign in to My 4418</a></p>:state==='denied'?<p className="my-empty" role="alert">An active team profile is required. Contact a mentor for access.</p>:state==='error'?<p className="my-empty" role="alert">{error} <button onClick={()=>setRefresh(x=>x+1)}>Try again</button></p>:data&&(management?(data.admin?<AnnouncementManager/>:<p role="alert">Only active mentors and admins can manage announcements.</p>):<>
 <HomeTasks/>
 {shift&&<div className="my-grid"><Card title={shiftTitle} href="#attendance/shift-schedule" action="Open shift schedule" icon={<ClipboardCheck size={19}/>}>
  {shift.state==='loading'?<p role="status">Checking your schedule…</p>:shift.state==='error'?<p>Schedule status is unavailable. Open your schedule or refresh Home to try again.</p>:latest?.status==='pending'?<p>{approved?'Your approved schedule is unchanged while this request is reviewed.':'A reviewer needs to approve your schedule before it updates attendance.'}</p>:latest?.status==='changes_requested'?<p>Open your schedule to see what to update.</p>:approved?<><p>{shiftStartDate(approved)>today?`Starts ${weekLabel(shiftStartDate(approved))}.`:'Your approved schedule is active.'}</p>{required&&<p>Next required meeting: {required.title} · {mountainDateTime(required.starts_at)}</p>}</>:<p>Choose your commitment and regular meeting days for build season.</p>}
 </Card></div>}
 <PersonalAttentionPanel actions={actions} assignments={assignments}/>
 <section className={`my-next ${meeting?'has-meeting':'is-empty'}`} aria-labelledby="next-heading"><h2 id="next-heading"><CalendarDays size={18} aria-hidden="true"/>Next up</h2>{meeting?<div className="my-next-content"><div><h3>{meeting.title}</h3><p>{date(meeting.starts_at)} · {label(meeting.type)}</p><span className="my-pill">{meeting.required?'Required':'Optional'}</span>{meetingAction?.status?<span className="my-pill">{meetingAction.status}</span>:meetingAction?.open&&<span className="my-pill">Check-in open</span>}</div><a className="my-primary-link" href={meetingAction!.href}>{meetingAction!.action}<ArrowRight size={16} aria-hidden="true"/></a></div>:<p>No required meetings scheduled. <a href="#attendance">View calendar →</a></p>}{data.personal.pending>0&&<p className="my-request-summary"><a href="#attendance">{data.personal.pending} attendance {data.personal.pending===1?'request':'requests'} awaiting review →</a><span>Waiting for attendance review. Nothing to do right now.</span></p>}</section>
 {activeAnnouncements.length>0&&<section id="home-announcements" className={`my-announcement-section ${activeAnnouncements.length?'has-announcements':'is-empty'}`} aria-labelledby="announcements-heading"><h2 id="announcements-heading"><Megaphone size={18} aria-hidden="true"/>Announcements</h2><div className="my-announcements">{activeAnnouncements.map(a=><article className={`my-card announcement ${a.severity}`} key={a.id}>{a.severity!=='normal'&&<span className="my-pill">{label(a.severity)}</span>}<h3>{a.title}</h3><p>{a.body}</p><AnnouncementImage path={a.image_path}/><small>{date(a.created_at)}</small></article>)}</div>{!activeAnnouncements.length&&<p className="my-quiet">You’re up to date. No new announcements.</p>}</section>}
 <section className="my-activity" aria-labelledby="activity-heading"><h2 id="activity-heading">My activity</h2><div className="my-grid"><Card icon={<ClipboardCheck size={19}/>} title="My attendance" href="#attendance" action="View attendance">{data.personal.percent===null?<p>No completed required meetings yet.</p>:<p className="my-number">{data.personal.percent}% <small>attendance</small></p>}{data.personal.strikes>0&&<p>{data.personal.strikes} active {data.personal.strikes===1?'attendance notice':'attendance notices'}</p>}</Card><Card icon={<Wallet size={19}/>} title="My purchase orders" href="https://finance.frc4418.org/" action="View purchase orders">{data.orders.length?<ul className="my-rows">{data.orders.map(p=><li key={p.id}><a href={`https://finance.frc4418.org/#po/${p.id}`}>PO #{p.po_number} · {p.vendor}</a><span className="my-order-meta"><strong>{money(p.amount)}</strong><span className="my-order-status">{label(p.status)}</span></span>{p.status==='awaiting_approval'&&<small>{p.approvals}/2 approvals for this submission</small>}<small className="my-order-next-step">{purchaseNextStep(p.status,p.approvals)}</small></li>)}</ul>:<p>No purchase orders yet.</p>}</Card></div></section>
 {data.attention&&(data.robot||data.inventory&&(data.inventory.low>0||data.inventory.out>0))&&<section className="my-team-status" aria-labelledby="status-heading"><h2 id="status-heading">Team status</h2>{data.robot&&<a href="https://pit.frc4418.org/"><Wrench size={19} aria-hidden="true"/><span>{data.robot.event}: {data.robot.readiness==='READY'?'Robot ready':data.robot.readiness==='NOT READY'?'Robot needs attention':'Check robot readiness'} · {data.robot.open} open issues · {data.robot.blocking} blocking</span><ArrowRight size={16} aria-hidden="true"/></a>}{data.inventory&&(data.inventory.low>0||data.inventory.out>0)&&<a href="https://inventory.frc4418.org/#restock"><Package size={19} aria-hidden="true"/><span><strong>Inventory</strong> · {data.inventory.out} {data.inventory.out===1?'item':'items'} out of stock · {data.inventory.low} low stock</span><ArrowRight size={16} aria-hidden="true"/></a>}</section>}

 </>)}

 </section>;
}

