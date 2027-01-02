import { useEffect, useState } from 'react';
import { rpc, type Meeting } from './service';

const labels = ['Team meeting','Offseason meeting','Preseason meeting','Build season meeting','Competition season meeting','Team kickoff','Kickoff planning meeting'];
type Published = {published:boolean;label:string|null};
export function FamilyPublication({meeting}:{meeting:Meeting}){
 const [open,setOpen]=useState(false);
 const [record,setRecord]=useState<Published|null>(null), [label,setLabel]=useState(''), [error,setError]=useState(''), [busy,setBusy]=useState(false);
 useEffect(()=>{
  if(!open)return;
  let live=true;setRecord(null);setError('');
  void rpc('families_meeting_publication',{mid:meeting.id}).then((r:Published)=>{
   if(live && typeof r?.published==='boolean'){setRecord(r);setLabel(r.published?r.label||'':'');}
  }).catch(()=>{if(live)setError('Cannot load family calendar status.');});
  return ()=>{live=false;};
 },[meeting.id,open]);
 const save=async()=>{
  setBusy(true);setError('');
  try {
   const r:Published=await rpc('families_meeting_publication',{mid:meeting.id,new_label:label||null,apply_change:true});
   setRecord(r);setLabel(r.published?r.label||'':'');
  }catch{setError('Unable to update family calendar. Try again.');}
  finally{setBusy(false);}
 };
 return <details className="att-meeting-tools" onToggle={e=>setOpen(e.currentTarget.open)}><summary>Family calendar {record?record.published?'· Published':'· Private':''}</summary>
  <p className="att-muted">Published dates follow this attendance meeting automatically. Only the public label and time are shared, never the roster or check-in details.</p>
  {open&&!record&&!error&&<p role="status" className="att-muted">Loading family calendar status…</p>}
  {error&&<p className="att-error" role="alert">{error}</p>}
  {record&&<><label>Public calendar label<select value={label} disabled={busy} onChange={e=>setLabel(e.target.value)}><option value="">Private · do not publish</option>{labels.map(v=><option key={v} value={v}>{v}</option>)}</select></label>
   <button type="button" disabled={busy || label===(record.published?record.label:'')} onClick={()=>void save()}>{busy?'Saving…':'Save family visibility'}</button>
  </>}
 </details>;
}
