import { useEffect, useState } from 'react';
import { rpc } from './service';

type Row = {date:string;title:string;start:string;end:string;shift_managed:boolean;required?:boolean;state:'new'|'existing'|'created'|'conflict'};
const call = (apply_changes:boolean) => rpc('team_attendance_import_2027_complete_schedule',{apply_changes}) as Promise<Row[]>;
const day = new Intl.DateTimeFormat('en-US',{timeZone:'America/Denver',month:'short',day:'numeric',weekday:'short'});
const time = new Intl.DateTimeFormat('en-US',{timeZone:'America/Denver',hour:'numeric',minute:'2-digit'});

export function ImportBuildSchedule() {
  const [rows,setRows]=useState<Row[]>([]);
  const [busy,setBusy]=useState(true);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [checked,setChecked]=useState(false);
  useEffect(()=>{
    let current=true;
    call(false).then(data=>{if(current)setRows(data);})
      .catch(()=>{if(current)setError('An Attendance lead or mentor account is required to preview this schedule.');})
      .finally(()=>{if(current)setBusy(false);});
    return ()=>{current=false;};
  },[]);
  async function apply() {
    setBusy(true);setError('');setMessage('');setChecked(false);
    try {
      const result=await call(true);
      setRows(result);
      const count=result.filter(row=>row.state==='created').length;
      setMessage(count+' '+(count===1?'meeting':'meetings')+' added. Existing matches were kept.');
    } catch {
      setError('Could not confirm the result. Reload the preview before retrying. Existing meetings will not be added twice.');
    } finally { setBusy(false); }
  }
  const newCount=rows.filter(row=>row.state==='new').length;
  const conflicts=rows.filter(row=>row.state==='conflict').length;
  return <section className="att-card">
    <h1>Set up 2027 build meetings</h1>
    <p>All times are Mountain. Jan. 9 kickoff is required for all active participants. Approved shifts apply to the 55 regular meetings. The Jan. 10 kickoff follow-up stays optional and separate.</p>
    <p>This creates future draft meetings. It doesn’t open check-in, send notices or change strikes.</p>
    {busy&&<p role="status">{rows.length?'Adding meetings…':'Loading meeting preview…'}</p>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
    {rows.length>0&&<>
      <p>{newCount} to add · {conflicts} conflicts · {rows.length-newCount-conflicts} already in Attendance</p>
      <details><summary>Review all {rows.length} dates</summary>
        <ul>{rows.map(row=><li key={row.date}>{day.format(new Date(row.start))}, {time.formatRange(new Date(row.start),new Date(row.end))} · {row.required?'Required for all active participants':row.shift_managed?'Uses approved shifts':'Optional'} · {row.state}</li>)}</ul>
      </details>
      {newCount>0&&conflicts===0&&<>
        <label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)} /> I’ve checked the dates and want to add them to Attendance.</label>
        <p><button type="button" disabled={!checked||busy} onClick={()=>void apply()}>Add {newCount} {newCount===1?'meeting':'meetings'}</button></p>
      </>}
      {conflicts>0&&<p role="alert">Resolve the flagged dates in Attendance before adding the schedule.</p>}
    </>}
    <a href="#attendance/calendar">Back to Attendance calendar</a>
  </section>;
}
