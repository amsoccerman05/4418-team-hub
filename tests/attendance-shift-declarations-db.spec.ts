import {test,expect} from "@playwright/test";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {currentWeek, effectiveDeclarations, parseShifts, plannedMinutes, weekIsValid} from "../src/attendance/shift-schedule-model";

const id = (n: number) => "00000000-0000-0000-0000-" + String(n).padStart(12,"0");
const table = "public.team_attendance_shift_declarations";
const migration = "supabase/migrations/20261209214111_attendance_shift_declarations.sql";
let db: PGlite;
const fixtureShifts = [{day:1,start:1050,end:1260},{day:6,start:540,end:960}];
const thisWeek = "date_trunc('week', statement_timestamp() at time zone 'America/Denver')::date";
async function as(n: number, role = "authenticated") {
  await db.exec(`reset role;select set_config('test.uid','${id(n)}',false);set role ${role};`);
}
const insert = (shifts: unknown = fixtureShifts) => db.query<any>(
  `insert into ${table}(commitment,effective_week,shifts) values ('part_time',${thisWeek},$1) returning *`,
  [JSON.stringify(shifts)]);
test.beforeEach(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('test.uid', true),'')::uuid
    $$;
    create table public.profiles(id uuid primary key, display_name text, role text, active boolean);
    insert into public.profiles values ${[
      [1,"student",true],[2,"student",true],[3,"mentor",true],[4,"admin_lead",true],[5,"student",false],
      [6,"project_lead",true],[7,"lead",true],[8,"admin",true],
    ].map(([n,role,active]) => `('${id(Number(n))}','Test','${role}',${active})`).join(",")};
    create table public.test_position(person uuid, pos text, active boolean);
    insert into public.test_position values ('${id(4)}','program_manager',true),('${id(7)}','product_technical_manager',true);
    create function public.team_has_any_position(keys text[]) returns boolean language sql stable security definer set search_path='' as $$
      select exists(select 1 from public.test_position t join public.profiles p on p.id=t.person
        where p.active and t.active and p.id=auth.uid() and t.pos=any(keys))
    $$;
    create schema team_attendance_private;
    grant usage on schema team_attendance_private to authenticated;
    create function team_attendance_private.role() returns text language sql stable security definer set search_path='' as $$
      select role from public.profiles where active and id=auth.uid()
    $$;
    create function team_attendance_private.manager() returns boolean language sql stable set search_path='' as $$
      select coalesce(team_attendance_private.role() in ('admin_lead','mentor','admin'), false)
    $$;
    create function team_attendance_private.reader() returns boolean language sql stable set search_path='' as $$
      select team_attendance_private.manager()
    $$;
    create function team_attendance_private.participant() returns boolean language sql stable set search_path='' as $$
      select coalesce(team_attendance_private.role() in ('student','project_lead','lead','admin_lead'), false)
    $$;
    create function team_attendance_private.is_participant(person uuid) returns boolean language sql stable security definer set search_path='' as $$
      select exists(select 1 from public.profiles where active and id=person and role in ('student','project_lead','lead','admin_lead'))
    $$;
    create table public.team_meetings(id uuid primary key,title text,meeting_type text,requirement text,status text,starts_at timestamptz,ends_at timestamptz);
    create table public.team_meeting_members(meeting_id uuid,student_id uuid,required boolean, primary key(meeting_id,student_id));
    create table public.team_attendance(status text,id uuid default gen_random_uuid(),meeting_id uuid,student_id uuid,
      physical_status text default 'pending',review_status text default 'not_required',checked_in_at timestamptz,left_at timestamptz,notice_at timestamptz,reviewed_at timestamptz,version integer default 1);
    create table public.team_attendance_strikes(attendance_id uuid);
    insert into public.team_attendance(status) values ('unchanged');
  `);
  await db.exec(readFileSync(migration,"utf8"));
  await db.exec(readFileSync("supabase/migrations/20261210031500_attendance_season_shift_plans.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261212001120_attendance_shift_kickoff_review.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261212001519_attendance_weekly_shift_hours.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261212004900_attendance_weekly_review_context.sql","utf8"));
});
test.afterEach(() => db.close());

test("participants can submit for themselves; ordinary students see only their own records", async () => {
  await as(1); const saved = (await insert()).rows[0];
  expect(saved).toMatchObject({student_id:id(1),status:"pending",reviewed_by:null,reviewed_at:null,shifts:fixtureShifts});
  await expect(insert()).rejects.toThrow(/attendance_shift_one_pending/);
  await as(2); expect((await db.query(`select * from ${table}`)).rows).toEqual([]);
  expect((await db.query(`update ${table} set status='withdrawn' returning id`)).rows).toEqual([]);
  await insert();
  await as(3); expect((await db.query(`select * from ${table}`)).rows).toHaveLength(2);
  await as(4); expect((await db.query(`select * from ${table}`)).rows).toHaveLength(2);
  await as(6); expect((await insert()).rows[0].student_id).toBe(id(6));
  await as(7); expect((await insert()).rows[0].student_id).toBe(id(7));
  await as(8); expect((await db.query(`select * from ${table}`)).rows).toHaveLength(4);
});
test("decisions are reviewer-stamped; approved and withdrawn revisions cannot be rewritten", async () => {
  await as(1); const row = (await insert()).rows[0];
  await expect(db.query(`update ${table} set status='approved' where id=$1`,[row.id])).rejects.toThrow();
  await expect(db.query(`update ${table} set reviewed_by=$1 where id=$2`,[id(3),row.id])).rejects.toThrow(/permission denied/);
  await expect(db.query(`update ${table} set commitment='full_time' where id=$1`,[row.id])).rejects.toThrow(/permission denied/);
  await expect(db.query(`delete from ${table} where id=$1`,[row.id])).rejects.toThrow(/permission denied/);
  await as(4); const own = (await insert()).rows[0];
  await expect(db.query(`update ${table} set status='approved' where id=$1`,[own.id])).rejects.toThrow();
  await expect(db.query(`update ${table} set status='changes_requested' where id=$1`,[row.id])).rejects.toThrow();
  const changes = (await db.query<any>(`update ${table} set status='changes_requested',decision='check_times' where id=$1 returning *`,[row.id])).rows[0];
  expect(changes).toMatchObject({student_id:id(1),reviewed_by:id(4),decision:"check_times"});
  expect(changes.reviewed_at).not.toBeNull();
  expect((await db.query(`update ${table} set status='approved',decision=null where id=$1 returning id`,[row.id])).rows).toEqual([]);
  await as(1); const retry = (await insert()).rows[0];
  const withdrawn = (await db.query<any>(`update ${table} set status='withdrawn' where id=$1 returning *`,[retry.id])).rows[0];
  expect(withdrawn).toMatchObject({status:"withdrawn",reviewed_by:null,reviewed_at:null});
  const revision = (await insert()).rows[0];
  await as(3);
  const approved = (await db.query<any>(`update ${table} set status='approved' where id=$1 returning *`,[revision.id])).rows[0];
  expect(approved).toMatchObject({status:"approved",reviewed_by:id(3)});
  await as(1); await insert();
  expect((await db.query(`select * from ${table} where status='approved'`)).rows).toHaveLength(1);
  await db.exec("reset role");
  expect((await db.query("select status from public.team_attendance")).rows).toEqual([{status:"unchanged"}]);
});
test("server rejects anonymous, inactive, forged and malformed data", async () => {
  await as(1);
  for (const malformed of [[],{},[{day:1,start:100,end:100}],[{day:8,start:100,end:200}],
    [{day:1,start:-1,end:200}],[{day:1,start:"100",end:200}],[{day:1,start:100,end:1440}],
    [{day:1,start:100,end:200,reason:"private"}],[fixtureShifts[0],fixtureShifts[0]]]) {
    await expect(insert(malformed)).rejects.toThrow(/check constraint/);
  }
  await expect(db.query(`insert into ${table}(student_id,commitment,effective_week,shifts) values ($1,'full_time',${thisWeek},$2)`,[id(2),JSON.stringify(fixtureShifts)])).rejects.toThrow(/row-level security/);
  for(const date of [`${thisWeek}-7`,`${thisWeek}+1`,`${thisWeek}+700`]){
    await expect(db.query(`insert into ${table}(commitment,effective_week,shifts) values ('full_time',${date},$1)`,[JSON.stringify(fixtureShifts)])).rejects.toThrow();
  }
  await as(1); await insert();
  await db.exec(`reset role;update public.profiles set active=false where id='${id(1)}';`);
  await as(1); expect((await db.query(`select * from ${table}`)).rows).toEqual([]);
  await as(5); await expect(insert()).rejects.toThrow(/row-level security/);
  await as(1,"anon"); await expect(db.query(`select * from ${table}`)).rejects.toThrow(/permission denied/);
});

test("weekly input uses Mountain Monday and does not auto-enforce commitment hours", () => {
  expect(currentWeek(new Date("2027-01-11T06:59:00Z"))).toBe("2027-01-04");
  expect(currentWeek(new Date("2027-01-11T07:00:00Z"))).toBe("2027-01-11");
  expect(weekIsValid("2027-01-12","2027-01-11")).toBe(false);
  const start = parseShifts([{checked:true,start:"17:30",end:"21:00"},{checked:false,start:"",end:""}]);
  expect(start.error).toBe("");
  expect(plannedMinutes(start.shifts)).toBe(210);
  expect(parseShifts([{checked:true,start:"21:00",end:"17:30"}]).error).toContain("after");
  const row = {id:"a",student_id:"s",commitment:"part_time",effective_week:"2027-01-11",shifts:fixtureShifts,
    status:"approved",submitted_at:"2026-12-09T19:00:00Z",reviewed_at:null,decision:null} as const;
  const result = effectiveDeclarations([row,{...row,id:"b",status:"pending"},
    {...row,id:"c",effective_week:"2027-01-18"},{...row,id:"d",effective_week:"2027-01-18",submitted_at:"2026-12-10T19:00:00Z"}],"2027-01-11");
  expect(result.current?.id).toBe("a");
  expect(result.upcoming.map(r => r.id)).toEqual(["d"]);
});

// The +8-day fixture models recurrence within a single calendar year.
const nextWeek = `(select monday from (select ${thisWeek}+7*n as monday from generate_series(1,3) n) fixture_weeks where extract(year from monday)=extract(year from monday+8) order by monday limit 1)`;
const seasonInsert = (sessions: string[], commitment = "part_time") => db.query<any>(
  `insert into ${table}(commitment,effective_week,shifts,season_session_ids)
   values ($1,${nextWeek},$2,$3::uuid[]) returning id,status,season_planned_minutes`,
  [commitment, JSON.stringify(fixtureShifts), `{${sessions.join(",")}}`]);
async function seedMeetings() {
  await db.exec(`reset role;
    insert into public.team_meetings
    select ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
      'Synthetic '||n, case when n=14 then 'offseason' else 'other' end,
      case when n=15 then 'selected' else 'optional' end, 'draft',
      (${nextWeek}+ day + begin_at) at time zone 'America/Denver',
      (${nextWeek}+ day + end_at) at time zone 'America/Denver'
    from (values (10,0,time '17:30',time '21:00'), (11,1,time '17:30',time '21:00'),
      (12,3,time '17:30',time '21:00'), (13,5,time '09:00',time '16:00'),
      (14,2,time '17:30',time '21:00'), (15,4,time '17:30',time '21:00'),
      (16,6,time '09:00',time '16:00'), (17,7,time '17:30',time '21:00'), (18,8,time '17:30',time '21:00'), (19,7,time '14:00',time '16:00')) r(n,day,begin_at,end_at);
    insert into public.team_meeting_members
      select id,'${id(1)}',requirement='selected' or meeting_type='offseason' from public.team_meetings;
    insert into public.team_attendance(meeting_id,student_id,review_status)
      select meeting_id,student_id,case when required then 'none' else 'not_required' end from public.team_meeting_members;`);
  await as(3);
  for (const n of [10,11,12,13,17]) await db.query("select public.team_attendance_set_season_plan_meeting($1,'build')",[id(n)]);
}
const memberships = async () => {
  await db.exec("reset role");
  return (await db.query("select meeting_id,required from public.team_meeting_members order by meeting_id")).rows;
};
test("approved seasonal selections update only this student's untouched eligible future meetings", async () => {
  await seedMeetings();
  await as(1);
  const visible = (await db.query<any>(`select public.team_attendance_season_plan_sessions(${nextWeek}) as sessions`)).rows[0].sessions;
  expect(visible.map((m:any)=>m.id)).toEqual([id(10),id(11),id(12),id(13)]);
  expect(Object.keys(visible[0]).sort()).toEqual(["ends_at","id","phase","starts_at","title"]);
  const plan = (await seasonInsert([id(10),id(13)])).rows[0];
  expect(plan.season_planned_minutes).toBe(630);
  expect((await memberships()).slice(0,4).map((r:any)=>r.required)).toEqual([false,false,false,false]);
  await as(7); // PTM can approve a recurring plan without meeting-manager permission.
  await db.query(`update ${table} set status='approved' where id=$1`,[plan.id]);
  expect((await memberships()).map((r:any)=>r.required)).toEqual([true,false,false,true,true,true,false,true,false,false]);
  expect((await db.query("select review_status from public.team_attendance where meeting_id=$1",[id(11)])).rows).toEqual([{review_status:"not_required"}]);
  await as(3);
  await db.query("select public.team_attendance_set_season_plan_meeting($1,'competition')",[id(18)]);
  await db.query("select public.team_attendance_set_season_plan_meeting($1,'competition')",[id(19)]);
  expect((await memberships()).find((r:any)=>r.meeting_id===id(18))).toMatchObject({required:false});
  expect((await memberships()).find((r:any)=>r.meeting_id===id(19))).toMatchObject({required:true});
  await as(1);
  const revise = (await seasonInsert([id(11),id(13)])).rows[0];
  await as(3);
  await db.query(`update ${table} set status='approved' where id=$1`,[revise.id]);
  expect((await memberships()).map((r:any)=>r.required)).toEqual([false,true,false,true,true,true,false,false,true,false]);
});
test("seasonal plans reject out-of-scope IDs and preserve a previously approved plan if the week has opened", async () => {
  await seedMeetings();
  for (const n of [14,15,16]) await expect(db.query("select public.team_attendance_set_season_plan_meeting($1,'build')",[id(n)])).rejects.toThrow(/future optional regular/);
  await as(1);
  await expect(db.query("select public.team_attendance_set_season_plan_meeting($1,'build')",[id(10)])).rejects.toThrow(/leadership required/);
  await expect(seasonInsert([id(10),id(13),id(14)])).rejects.toThrow(/not available/);
  await expect(seasonInsert([id(10)])).rejects.toThrow(/Saturday/);
  await expect(seasonInsert([id(10),id(13)],"full_time")).rejects.toThrow(/weekly target/);
  const plan = (await seasonInsert([id(10),id(13)])).rows[0];
  await as(3);
  await db.query(`update ${table} set status='approved' where id=$1`,[plan.id]);
  await as(1);
  const revision = (await seasonInsert([id(11),id(13)])).rows[0];
  await db.exec(`reset role; update public.team_meetings set status='open' where id='${id(10)}';`);
  await as(3);
  await expect(db.query(`update ${table} set status='approved' where id=$1`,[revision.id])).rejects.toThrow(/planning week has begun/);
  expect((await memberships()).map((r:any)=>r.required)).toEqual([true,false,false,true,true,true,false,true,false,false]);
});

test("PM and PTM may review, ordinary Admin Leads may submit but not review", async () => {
  await as(1);
  const student = (await insert()).rows[0];
  await as(4);
  const pm = (await insert()).rows[0];
  expect((await db.query("select public.team_attendance_can_review_shifts() as allowed")).rows).toEqual([{allowed:true}]);
  await as(7);
  expect((await db.query("select public.team_attendance_can_review_shifts() as allowed")).rows).toEqual([{allowed:true}]);
  expect((await db.query(`update ${table} set status='approved' where id=$1 returning id`,[pm.id])).rows).toEqual([{id:pm.id}]);
  await db.exec("reset role; update public.test_position set active=false;");
  await as(4);
  expect((await db.query("select public.team_attendance_can_review_shifts() as allowed")).rows).toEqual([{allowed:false}]);
  expect((await db.query(`update ${table} set status='approved' where id=$1 returning id`,[student.id])).rows).toEqual([]);
  expect((await insert()).rows[0]).toMatchObject({student_id:id(4),status:"pending"});
  await as(3);
  expect((await db.query(`update ${table} set status='approved' where id=$1 returning id`,[student.id])).rows).toEqual([{id:student.id}]);
});

test("a kickoff declaration becomes current Saturday, not at the start of kickoff week", () => {
  const row = {id:"kickoff",student_id:id(1),commitment:"part_time",effective_week:"2027-01-11",
    kickoff_start:"2027-01-09",shifts:fixtureShifts,status:"approved",submitted_at:"2026-12-20T20:00:00Z",
    reviewed_at:"2026-12-21T20:00:00Z",decision:null} as const;
  const plan = {...row,shifts:[...fixtureShifts]};
  expect(effectiveDeclarations([plan],"2027-01-04","2027-01-08").upcoming).toEqual([plan]);
  expect(effectiveDeclarations([plan],"2027-01-04","2027-01-09").current).toEqual(plan);
});

test("server expects approved kickoff weekdays only on or after Kickoff Saturday", async () => {
  await db.query(`insert into ${table}(student_id,commitment,effective_week,kickoff_start,shifts,status,reviewed_at,reviewed_by,season_weekdays)
    values ($1,'part_time','2027-01-11','2027-01-09',$2,'approved',now(),$3,array[1,6]::smallint[])`,
    [id(1),JSON.stringify(fixtureShifts),id(3)]);
  const result = await db.query(`select ts, team_attendance_private.season_plan_expected($1,ts) as expected
    from unnest(array['2027-01-08T23:30:00Z','2027-01-09T16:00:00Z','2027-01-12T00:30:00Z',
      '2027-01-13T00:30:00Z']::timestamptz[]) as ts`,[id(1)]);
  expect(result.rows.map(row => row.expected)).toEqual([null,true,true,false]);
});

test("weekly makeup replaces lost hours without changing the optional day or absence", async () => {
  const week = `(${thisWeek}-14)`;
  await db.query(`insert into ${table}(student_id,commitment,effective_week,shifts,status,reviewed_at,reviewed_by,season_weekdays)
    values ($1,'part_time',${week},$2,'approved',now(),$3,array[1,6]::smallint[]),
      ($4,'full_time',${week},$2,'approved',now(),$3,array[1,6]::smallint[])`,
    [id(1),JSON.stringify(fixtureShifts),id(3),id(2)]);
  await db.exec(`insert into public.team_meetings
    select ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,
      'Synthetic '||n, case when n=15 then 'offseason' else 'other' end, 'optional', 'finalized',
      (${week}+ day + begin_at) at time zone 'America/Denver',
      (${week}+ day + end_at) at time zone 'America/Denver'
    from (values (10,0,time '17:30',time '21:00'), (11,3,time '17:30',time '21:00'),
      (12,5,time '09:00',time '16:00'), (13,3,time '18:30',time '20:00'),
      (14,1,time '17:30',time '21:00'), (15,4,time '17:30',time '21:00')) r(n,day,begin_at,end_at);
    insert into team_attendance_private.season_plan_meetings select id,'build' from public.team_meetings;
    insert into public.team_meeting_members select id,'${id(1)}',id in ('${id(10)}','${id(12)}') from public.team_meetings;
    insert into public.team_attendance(meeting_id,student_id,physical_status,review_status,checked_in_at,left_at)
      select id,'${id(1)}',case when id='${id(10)}' then 'absent' else 'present' end,
        case when id='${id(10)}' then 'denied' else 'not_required' end,
        case when id<>'${id(10)}' then starts_at-interval '15 minutes' end,
        case when id not in ('${id(10)}','${id(14)}') then ends_at+interval '10 minutes' end from public.team_meetings;`);
  const report = async (team = false, w = week) => (await db.query<any>(
    `select public.team_attendance_weekly_shift_hours(${w},$1) as rows`,[team])).rows[0].rows;
  await as(1);
  expect(await report()).toMatchObject([{student_id:id(1),target_minutes:600,credited_minutes:630,makeup_minutes:210,incomplete:1,state:"met",
    scheduled_attended:1,scheduled_completed:2,saturday:"recorded",pending_change:false,
    expected_meetings:[{id:id(10)},{id:id(12)}], makeup_options:[],checkouts_to_review:[]}]);
  await expect(report(true)).rejects.toThrow(/Attendance access required/);
  await as(3);
  expect(await report(true)).toMatchObject([{student_id:id(1),state:"met",expected_meetings:[],makeup_options:[],
    checkouts_to_review:[{id:id(14)}]},{student_id:id(2),target_minutes:960,state:"not_configured",saturday:"not_scheduled"}]);
  expect(await report(true,thisWeek)).toMatchObject([{student_id:id(1),state:"not_configured",credited_minutes:0},{student_id:id(2),state:"not_configured"}]);
  await db.exec(`reset role; update public.team_attendance set left_at=null where meeting_id in ('${id(11)}','${id(13)}');`);
  await as(1);
  expect(await report()).toMatchObject([{credited_minutes:420,makeup_minutes:0,state:"needs_review",incomplete:3}]);
  await db.exec("reset role");
  expect((await db.query(`select review_status,physical_status from public.team_attendance where meeting_id=$1`,[id(10)])).rows).toEqual([{review_status:"denied",physical_status:"absent"}]);
  expect((await db.query(`select required from public.team_meeting_members where meeting_id=$1`,[id(11)])).rows).toEqual([{required:false}]);
});

test("a pending change is flagged without replacing the approved coverage", async () => {
  await db.query(`insert into ${table}(student_id,commitment,effective_week,shifts,status,reviewed_at,reviewed_by,season_weekdays)
    values ($1,'part_time',${thisWeek},$2,'approved',now(),$3,array[1,6]::smallint[])`,
    [id(1),JSON.stringify(fixtureShifts),id(3)]);
  await as(1);
  await db.query(`insert into ${table}(commitment,effective_week,shifts)
    values ('full_time',${thisWeek},$1)`,[JSON.stringify(fixtureShifts)]);
  const report = async () => (await db.query<any>(
    `select public.team_attendance_weekly_shift_hours(${thisWeek},false) as rows`)).rows[0].rows;
  expect(await report()).toMatchObject([{pending_change:true,commitment:"part_time",target_minutes:600}]);
  await as(2);
  expect(await report()).toEqual([]);
});
