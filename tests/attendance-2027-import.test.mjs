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
        if p->>'requirement'<>'optional' or p->>'meeting_type'<>'other' then raise exception 'bad meeting'; end if;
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
  } finally { await db.close(); }
});

test('required kickoff is manager-only, explicit, idempotent and conflicts never overwrite', async () => {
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
        requirement text, status text not null default 'draft', starts_at timestamptz, ends_at timestamptz);
      create table team_attendance_private.season_plan_meetings(meeting_id uuid primary key, phase text);
      create function public.team_attendance_manage(action text,p jsonb) returns jsonb language plpgsql as $$
      declare i uuid; begin
        if auth.uid() is null or not team_attendance_private.manager() or action<>'create' then raise exception 'bad actor or action'; end if;
        if p->>'requirement'<>'active' or p->>'meeting_type'<>'other' then raise exception 'bad meeting'; end if;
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
    const migration=readFileSync('supabase/migrations/20261220001500_attendance_setup_2027_kickoff.sql','utf8')
      .replace("clock_timestamp() + interval '30 minutes'", "'2026-12-13T10:00:00Z'::timestamptz");
    await db.exec(migration);
    const as = async n=>db.exec(`reset role; select set_config('test.uid','00000000-0000-0000-0000-00000000000${n}',false); set role authenticated;`);
    const call=async apply=>(await db.query('select public.team_attendance_setup_2027_kickoff($1) as result',[apply])).rows[0].result;
    await as(2);
    await assert.rejects(call(false), /Attendance leadership required/);
    await assert.rejects(call(true), /Attendance leadership required/);
    await db.exec('reset role; set role anon');
    await assert.rejects(call(false), /permission denied/);
    await as(1);
    const [preview]=await call(false);
    assert.equal(preview.state,'new');
    assert.equal(preview.date,'2027-01-09');
    assert.equal(new Date(preview.start).toISOString(),'2027-01-09T16:00:00.000Z');
    assert.equal(new Date(preview.end).toISOString(),'2027-01-09T23:00:00.000Z');
    assert.equal(preview.shift_managed,false);
    assert.deepEqual(Object.keys(preview).sort(),['date','end','shift_managed','start','state','title']);
    await db.exec(`reset role; insert into public.team_meetings(title,meeting_type,requirement,starts_at,ends_at) values
      ('Sunday','other','optional','2027-01-10T16:00Z','2027-01-10T23:00Z'),
      ('Overlap','other','optional','2027-01-09T16:00Z','2027-01-09T17:00Z');`);
    await as(1);
    assert.equal((await call(false))[0].state,'conflict');
    await assert.rejects(call(true),/Kickoff conflicts/);
    await db.exec("reset role; delete from public.team_meetings where title='Overlap'");
    await as(1);
    assert.equal((await call(true))[0].state,'created');
    assert.equal((await call(true))[0].state,'existing');
    await db.exec('reset role');
    assert.deepEqual((await db.query('select title,requirement,status from public.team_meetings order by starts_at')).rows,[
      {title:'Team kickoff',requirement:'active',status:'draft'},{title:'Sunday',requirement:'optional',status:'draft'}]);
  } finally { await db.close(); }
});
