// Only these already-public milestone dates live outside Attendance.
const milestones = [
 {id:'heartland-2027',type:'milestone',title:'Heartland Regional',allDay:true,start:'2027-03-17',end:'2027-03-21',location:'Mill Valley High School · Shawnee, KS',note:'Dates listed by FIRST. Team travel and load-in details will follow.',url:'https://frc-events.firstinspires.org/2027/ksla'},
 {id:'denver-2027',type:'milestone',title:'Denver Regional',allDay:true,start:'2027-04-07',end:'2027-04-11',location:'Ritchie Center · University of Denver',note:'Dates listed by FIRST. Team load-in and meal details will follow.',url:'https://frc-events.firstinspires.org/2027/code'}
];
const labels = new Set(['Team meeting','Offseason meeting','Preseason meeting','Build season meeting','Competition season meeting','Team kickoff','Kickoff planning meeting']);
export function eventsFromSchedule(rows) {
 if (!Array.isArray(rows) || rows.length > 1500) throw new Error('Invalid schedule');
 const seen = new Set();
 const meetings = rows.map(r => {
  if (!r || typeof r.id!=='string' || !/^[a-z0-9-]{1,80}$/.test(r.id) || seen.has(r.id) || !labels.has(r.title) ||
      !Number.isFinite(Date.parse(r.start)) || !(Date.parse(r.end)>Date.parse(r.start)) ||
      !Number.isInteger(r.version) || r.version<1 || typeof r.optional!=='boolean' || typeof r.required!=='boolean') throw new Error('Invalid meeting');
  seen.add(r.id);
  // Reconstruct the allowlisted fields, never forward arbitrary RPC attributes.
  const out={id:r.id,type:r.title==='Team kickoff'?'milestone':'meeting',title:r.title,start:r.start,end:r.end,optional:r.optional,required:r.required,version:r.version};
  if(r.id==='kickoff-2027') {
   out.url='https://www.firstinspires.org/programs/frc/game-and-season';
   out.note=r.required?'Required for the whole team.':'Check team updates for attendance expectations.';
  } else if (/^build-2027-\d\d-\d\d$/.test(r.id)) out.location='STEM School Highlands Ranch · lab entrance';
  if(r.optional) out.note='Optional meeting.';
  return out;
 });
 return [...meetings,...milestones].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start)||a.id.localeCompare(b.id));
}
const escapeText=s=>String(s).replaceAll('\\','\\\\').replace(/\r\n|\r|\n/g,'\\n').replaceAll(';','\\;').replaceAll(',','\\,');
const utc=s=>new Date(s).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
const enc=new TextEncoder();
const fold=line=>{let out='',size=0; for(const c of line){const bytes=enc.encode(c).length;if(size+bytes>75){out+='\r\n ';size=1;}out+=c;size+=bytes;}return out;};
export function calendar(events) {
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//FRC 4418 IMPULSE//Family Schedule//EN','CALSCALE:GREGORIAN','X-WR-CALNAME:4418 Family Schedule','X-WR-TIMEZONE:America/Denver'];
 for(const e of events) {
  lines.push('BEGIN:VEVENT','UID:'+e.id+'@frc4418.org','DTSTAMP:20270102T000000Z','DTSTART'+(e.allDay?';VALUE=DATE:'+e.start.replaceAll('-',''):':'+utc(e.start)),'DTEND'+(e.allDay?';VALUE=DATE:'+e.end.replaceAll('-',''):':'+utc(e.end)),'SUMMARY:'+escapeText(e.title+(e.optional?' (optional)':'')));
  if(e.version) lines.push('SEQUENCE:'+e.version);
  if(e.location) lines.push('LOCATION:'+escapeText(e.location));
  if(e.note) lines.push('DESCRIPTION:'+escapeText(e.note));
  if(e.url) lines.push('URL:'+e.url);
  lines.push('END:VEVENT');
 }
 return [...lines,'END:VCALENDAR'].map(fold).join('\r\n')+'\r\n';
}
