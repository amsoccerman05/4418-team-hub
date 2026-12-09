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
    create schema team_attendance_private;
    grant usage on schema team_attendance_private to authenticated;
    create function team_attendance_private.role() returns text language sql stable security definer set search_path='' as $$
      select role from public.profiles where active and id=auth.uid()
    $$;
    create function team_attendance_private.manager() returns boolean language sql stable set search_path='' as $$
      select coalesce(team_attendance_private.role() in ('admin_lead','mentor','admin'), false)
    $$;
    create function team_attendance_private.participant() returns boolean language sql stable set search_path='' as $$
      select coalesce(team_attendance_private.role() in ('student','project_lead','lead','admin_lead'), false)
    $$;
    create table public.team_attendance(status text);
    insert into public.team_attendance values ('unchanged');
  `);
  await db.exec(readFileSync(migration,"utf8"));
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
