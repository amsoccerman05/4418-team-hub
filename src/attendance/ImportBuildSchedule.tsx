import { useEffect, useState } from 'react';
import { rpc } from './service';

type Row = {date:string;title:string;start:string;end:string;shift_managed:boolean;state:'new'|'existing'|'created'|'conflict'};
const call = (apply_changes:boolean) => rpc('team_attendance_import_2027_build_schedule',{apply_changes}) as Promise<Row[]>;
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
      setMessage(result.filter(row=>row.state==='created').length+' meetings added. Existing matches were kept.');
    } catch {
      setError('Could not confirm the result. Reload the preview before retrying. Existing meetings will not be added twice.');
    } finally { setBusy(false); }
  }
  const newCount=rows.filter(row=>row.state==='new').length;
  const conflicts=rows.filter(row=>row.state==='conflict').length;
  return <section className="att-card">
    <h1>Set up 2027 build meetings</h1>
    <p>All times are Mountain. Approved shifts apply to the 55 regular meetings. The Jan. 10 kickoff follow-up stays optional and separate.</p>
    <p>This creates future draft meetings. It doesn’t open check-in, send notices or change strikes.</p>
    {busy&&<p role="status">{rows.length?'Adding meetings…':'Loading meeting preview…'}</p>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
    {rows.length>0&&<>
      <p>{newCount} to add · {conflicts} conflicts · {rows.length-newCount-conflicts} already in Attendance</p>
      <details><summary>Review all {rows.length} dates</summary>
        <ul>{rows.map(row=><li key={row.date}>{day.format(new Date(row.start))}, {time.formatRange(new Date(row.start),new Date(row.end))} · {row.shift_managed?'Uses approved shifts':'Optional'} · {row.state}</li>)}</ul>
      </details>
      {newCount>0&&conflicts===0&&<>
        <label><input type="checkbox" checked={checked} disabled={busy} onChange={e=>setChecked(e.target.checked)} /> I’ve checked the dates and want to add them to Attendance.</label>
        <p><button type="button" disabled={!checked||busy} onClick={()=>void apply()}>Add {newCount} meetings</button></p>
      </>}
      {conflicts>0&&<p role="alert">Resolve the flagged dates in Attendance before adding the schedule.</p>}
    </>}
    <RequiredKickoffSetup />
    <a href="#attendance/calendar">Back to Attendance calendar</a>
  </section>;
}

const callKickoff = (apply_changes: boolean) =>
  rpc('team_attendance_setup_2027_kickoff', {apply_changes}) as Promise<Row[]>;

function RequiredKickoffSetup() {
  const [row, setRow] = useState<Row>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(apply: boolean) {
    setBusy(true);
    setError('');
    setRow(undefined);
    try {
      const [result] = await callKickoff(apply);
      if (!result) throw new Error('Missing kickoff result');
      setRow(result);
    } catch {
      setError('Could not confirm kickoff. Preview it again before retrying.');
    } finally {
      setBusy(false);
    }
  }
  return <section aria-label="Required Team kickoff">
    <h2>Required Team kickoff</h2>
    <p>Saturday, Jan. 9, 9:00 a.m.–4:00 p.m. Mountain. Required for all active students, regardless of weekly shift selections. Sunday’s optional meeting is unchanged.</p>
    <button type="button" disabled={busy} onClick={() => void run(false)}>Preview required kickoff</button>
    {busy && <p role="status">Checking kickoff…</p>}
    {error && <p role="alert">{error}</p>}
    {row?.state === 'new' && <p><button type="button" disabled={busy} onClick={() => void run(true)}>Add required kickoff</button></p>}
    {row?.state === 'conflict' && <p role="alert">Another meeting overlaps kickoff or kickoff is too close to start. No change was made.</p>}
    {(row?.state === 'created' || row?.state === 'existing') && <p role="status">Required kickoff is in Attendance.</p>}
  </section>;
}
