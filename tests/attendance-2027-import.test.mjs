import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { dates } from '../public/families/dates.mjs';

test('2027 import is manager-only, matches the public calendar and rolls back on conflict', async () => {
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema team_attendance_private;
      grant usage on schema team_attendance_private to authenticated;
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('test.uid',true),'')::uuid
      $$;
      create function team_attendance_private.manager() returns boolean language sql stable as $$
        select auth.uid()='00000000-0000-0000-0000-000000000001'::uuid
      $$;
      create table public.team_meetings(
        id uuid primary key default gen_random_uuid(), title text, meeting_type text,
        requirement text, starts_at timestamptz, ends_at timestamptz);
      create table team_attendance_private.season_plan_meetings(meeting_id uuid primary key, phase text);
      create function public.team_attendance_manage(action text,p jsonb) returns jsonb language plpgsql as $$
      declare i uuid; begin
        if auth.uid() is null or not team_attendance_private.manager() or action<>'create' then raise exception 'bad actor or action'; end if;
        if p->>'meeting_type'<>'other' or
           (p->>'title'='Team kickoff' and p->>'requirement'<>'active') or
           (p->>'title'<>'Team kickoff' and p->>'requirement'<>'optional') then
          raise exception 'bad meeting';
        end if;
        insert into public.team_meetings(title,meeting_type,requirement,starts_at,ends_at)
          values(p->>'title',p->>'meeting_type',p->>'requirement',(p->>'starts_at')::timestamptz,(p->>'ends_at')::timestamptz) returning id into i;
        return jsonb_build_object('id',i);
      end $$;
      create function public.team_attendance_set_season_plan_meeting(meeting_id uuid,phase text) returns jsonb language plpgsql as $$
      begin
        if not team_attendance_private.manager() or phase<>'build' then raise exception 'bad actor or phase'; end if;
        if (select extract(isodow from starts_at at time zone 'America/Denver') from public.team_meetings where id=meeting_id) in (3,7) then raise exception 'bad weekday'; end if;
        insert into team_attendance_private.season_plan_meetings values(meeting_id,phase);
        return '{}'::jsonb;
      end $$;
    `);
    const migration=readFileSync('supabase/migrations/20261213095000_attendance_import_2027_schedule.sql','utf8')
      .replace("clock_timestamp() + interval '30 minutes'", "'2026-12-13T10:00:00Z'::timestamptz");
    await db.exec(migration);
    const as = async n=>db.exec(`reset role; select set_config('test.uid','00000000-0000-0000-0000-00000000000${n}',false); set role authenticated;`);
    const call=async apply=>(await db.query('select public.team_attendance_import_2027_build_schedule($1) as result',[apply])).rows[0].result;
    await as(2);
    await assert.rejects(call(false), /Attendance leadership required/);
    await assert.rejects(call(true), /Attendance leadership required/);
    await db.exec('reset role; set role anon');
    await assert.rejects(call(false), /permission denied/);
    await as(1);
    const expected=dates.filter(d=>d.id.startsWith('build-'));
    const plan=await call(false);
    assert.equal(plan.length,56);
    assert.deepEqual(plan.map(p=>[p.date,new Date(p.start).toISOString(),new Date(p.end).toISOString()]),expected.map(e=>[e.id.slice(6),new Date(e.start).toISOString(),new Date(e.end).toISOString()]));
    assert.ok(plan.every(p=>p.state==='new'&&!('student_id' in p)));
    assert.deepEqual(plan.filter(p=>!p.shift_managed).map(p=>p.date),['2027-01-10']);
    await db.exec(`reset role;insert into public.team_meetings(title,meeting_type,requirement,starts_at,ends_at) values
      ('Existing conflicting meeting','other','optional','2027-04-06T17:45:00-06:00','2027-04-06T20:00:00-06:00');`);
    await as(1);
    assert.equal((await call(false)).at(-1).state,'conflict');
    await assert.rejects(call(true), /Schedule conflict on 2027-04-06/);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.team_meetings')).rows[0].n,1);
    await db.exec("delete from public.team_meetings where title='Existing conflicting meeting';");
    await as(1);
    assert.ok((await call(true)).every(p=>p.state==='created'));
    assert.ok((await call(true)).every(p=>p.state==='existing'));
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.team_meetings')).rows[0].n,56);
    assert.equal((await db.query('select count(*)::int as n from team_attendance_private.season_plan_meetings')).rows[0].n,55);
    // The roster-free complete setup adds the single required kickoff to the
    // previously imported 56 rows without changing, duplicating or reading rosters.
    const completeMigration=readFileSync('supabase/migrations/20270101025901_attendance_import_2027_kickoff.sql','utf8')
      .replace("clock_timestamp() + interval '30 minutes'", "'2026-12-13T10:00:00Z'::timestamptz");
    await db.exec(completeMigration);
    const full=async apply=>(await db.query('select public.team_attendance_import_2027_complete_schedule($1) as result',[apply])).rows[0].result;
    await as(2);
    await assert.rejects(full(false), /Attendance leadership required/);
    await assert.rejects(full(true), /Attendance leadership required/);
    await db.exec('reset role; set role anon');
    await assert.rejects(full(false), /permission denied/);
    await as(1);
    await assert.rejects(full(null), /Choose Preview or Add meetings/);
    const preview=await full(false);
    const kickoff=dates.find(row=>row.id==='kickoff-2027');
    assert.equal(preview.length,57);
    assert.deepEqual({...preview[0],start:new Date(preview[0].start).toISOString(),end:new Date(preview[0].end).toISOString()},{date:'2027-01-09',title:kickoff.title,start:'2027-01-09T16:00:00.000Z',end:'2027-01-09T23:00:00.000Z',shift_managed:false,required:true,state:'new'});
    assert.equal(new Date(preview[0].start).toISOString(),new Date(kickoff.start).toISOString());
    assert.equal(new Date(preview[0].end).toISOString(),new Date(kickoff.end).toISOString());
    assert.ok(preview.slice(1).every(row=>row.state==='existing'));
    assert.ok(preview.every(row=>Object.keys(row).every(key=>['date','title','start','end','shift_managed','required','state'].includes(key))));
    await db.exec(`reset role;
      insert into public.team_meetings(title,meeting_type,requirement,starts_at,ends_at)
      values('Conflicting kickoff','other','optional','2027-01-09T09:00:00-07:00','2027-01-09T16:00:00-07:00');`);
    await as(1);
    assert.equal((await full(false))[0].state,'conflict');
    await assert.rejects(full(true), /Schedule conflict on 2027-01-09/);
    await db.exec("reset role; delete from public.team_meetings where title='Conflicting kickoff';");
    // A conflict in the original series still prevents creation of the kickoff.
    await db.exec("update public.team_meetings set title='Conflicting meeting' where starts_at='2027-04-06T17:30:00-06:00'::timestamptz");
    await as(1);
    await assert.rejects(full(true), /Schedule conflict on 2027-04-06/);
    await db.exec('reset role');
    assert.equal((await db.query("select count(*)::int as n from public.team_meetings where title='Team kickoff'")).rows[0].n,0);
    await db.exec("update public.team_meetings set title='Build season meeting' where title='Conflicting meeting'");
    await as(1);
    const applied=await full(true);
    assert.equal(applied[0].state,'created');
    assert.equal(applied.slice(1).filter(row=>row.state==='existing').length,56);
    assert.ok((await full(true)).every(row=>row.state==='existing'));
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::int as n from public.team_meetings')).rows[0].n,57);
    assert.equal((await db.query('select count(*)::int as n from team_attendance_private.season_plan_meetings')).rows[0].n,55);
    assert.deepEqual((await db.query("select requirement,meeting_type from public.team_meetings where title='Team kickoff'")).rows,[{requirement:'active',meeting_type:'other'}]);

  } finally { await db.close(); }
});
