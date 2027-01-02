import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync,readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import {dates} from '../public/families/dates.mjs';

test('publication backfills exact public schedule and follows only published meetings with stable IDs',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role;
 create schema auth;create schema families_private;create schema team_attendance_private;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function team_attendance_private.manager() returns boolean language sql stable as $$select auth.uid()='00000000-0000-0000-0000-000000000001'::uuid$$;
 create table public.team_meetings(id uuid primary key default gen_random_uuid(),title text,meeting_type text,starts_at timestamptz,ends_at timestamptz,requirement text,version int default 1,code_hash text);
 create table team_attendance_private.season_plan_meetings(meeting_id uuid primary key,phase text);
 revoke all on schema families_private from public,anon,authenticated;
 `);
 for(const e of dates.filter(e=>e.id==='kickoff-2027'||e.id.startsWith('build-'))){
 const result=await db.query('insert into public.team_meetings(title,meeting_type,starts_at,ends_at,requirement,code_hash) values ($1,$2,$3,$4,$5,$6) returning id',[e.id==='kickoff-2027'?'Kickoff':e.title,'other',e.start,e.end,e.id==='kickoff-2027'?'active':'optional','SECRET']);
 if(e.id.startsWith('build-')&&e.id!=='build-2027-01-10') await db.query('insert into team_attendance_private.season_plan_meetings values($1,$2)',[result.rows[0].id,'build']);
 }
 const m=readdirSync('supabase/migrations').find(x=>x.endsWith('_families_live_attendance_calendar.sql'));
 await db.exec(readFileSync('supabase/migrations/'+m,'utf8').replace('m.starts_at<=clock_timestamp()',"m.starts_at<='2027-01-01'::timestamptz"));
 const privateMeeting=(await db.query("insert into public.team_meetings(title,meeting_type,starts_at,ends_at,requirement,code_hash) values ('SECRET','other','2027-01-20 10:00Z','2027-01-20 11:00Z','optional','SECRET') returning id")).rows[0].id;
 const read=async()=> (await db.query('select public.families_read_schedule() as data')).rows[0].data;
 await db.exec('set role anon');
 const first=await read();assert.equal(first.length,57);
 assert.equal(first.filter(r=>r.optional).length,1);assert.equal(first.filter(r=>r.required).length,1);
 assert.doesNotMatch(JSON.stringify(first),/SECRET|code_hash|student_id|meeting_id/);
 await assert.rejects(db.query('select * from public.team_meetings'),/permission denied/);
 await assert.rejects(db.query('select public.families_meeting_publication($1,$2,true)',[privateMeeting,'Team meeting']),/permission denied/);
 await db.exec('reset role; set role authenticated');
 await assert.rejects(db.query('select public.families_meeting_publication($1,$2,true)',[privateMeeting,'Team meeting']),/Attendance leadership required/);
 await db.exec("reset role;select set_config('test.uid','00000000-0000-0000-0000-000000000001',false);set role authenticated;");
 await db.query('select public.families_meeting_publication($1,$2,true)',[privateMeeting,'Team meeting']);
 const published=(await read()).find(r=>r.title==='Team meeting');assert.ok(published);
 await db.exec("reset role; update public.team_meetings set starts_at=starts_at+interval '2 hours', ends_at=ends_at+interval '2 hours',version=version+1 where title='SECRET'; set role anon;");
 const changed=(await read()).find(r=>r.id===published.id);assert.equal(Date.parse(changed.start)-Date.parse(published.start),7200000);assert.ok(changed.version>published.version);
 await db.exec('reset role;set role authenticated');
 await db.query('select public.families_meeting_publication($1,null,true)',[privateMeeting]);assert.equal((await read()).length,57);
 await db.query('select public.families_meeting_publication($1,$2,true)',[privateMeeting,'Team meeting']);assert.equal((await read()).find(r=>r.title==='Team meeting').id,published.id);
 }finally {await db.close();}
});
