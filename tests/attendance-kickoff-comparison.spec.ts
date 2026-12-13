import { test, expect } from "@playwright/test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { kickoffWindows, kickoffStats, perHundred } from "../src/attendance/kickoff-comparison-model";
import type { Data, Meeting } from "../src/attendance/service";

test("kickoff comparison matches the same number of elapsed Mountain dates", () => {
  expect(kickoffWindows(Date.parse("2027-01-09T06:59:59Z"),3)).toMatchObject({days:0,baseline:{from:"2026-01-10",to:"2026-01-30"},current:{from:"2027-01-09",to:null}});
  expect(kickoffWindows(Date.parse("2027-01-17T07:00:00Z"),3)).toMatchObject({days:8,baseline:{from:"2026-01-10",to:"2026-01-17"},current:{from:"2027-01-09",to:"2027-01-16"}});
  expect(kickoffWindows(Date.parse("2027-02-20T07:00:00Z"),3)).toMatchObject({days:21,current:{to:"2027-01-29"}});
  expect(perHundred({n:0,d:0})).toBeNull();
  expect(perHundred({n:0,d:3})).toBe(0);
  expect(perHundred({n:2,d:3})).toBe(66.7);
});
test("kickoff rates preserve separate coverage and exclude other dates or meeting types", () => {
  const now = Date.parse("2027-01-18T07:00:00Z");
  const make = (id: string,day: number, type = "other")=>({id,title:id,meeting_type:type,status:"finalized",starts_at:`2027-01-${day}T17:00:00Z`,ends_at:`2027-01-${day}T20:00:00Z`} as Meeting);
  const meetings = [make("present",10),make("absent",11),make("out",12,"stem_outreach"),make("before",8)];
  const data = {
    meetings, members:[], strikes:[], history:[],
    policy:{people:[{id:"sample",role:"student"}]},
    snapshots: meetings.map(m=>({meeting_id:m.id,student_id:"sample",required:true})),
    attendance: meetings.map(m=>({meeting_id:m.id,student_id:"sample",physical_status:m.id==="absent"?"absent":"left_early",review_status:"none",
      checked_in_at:m.id==="absent"?null:`${m.starts_at.slice(0,10)}T17:15:00Z`,left_at:m.id==="absent"?null:`${m.starts_at.slice(0,10)}T19:59:00Z`})),
  } as unknown as Data;
  const full={from:"2027-01-09",to:"2027-01-17"};
  const r=kickoffStats(data,full,"other",now,[{meeting_id:"present",performed_at:"2027-01-10T17:00:00Z"}]);
  expect(r).toMatchObject({finalized:2, absences:{n:1,d:2},late:{n:1,d:1},early:{n:1,d:1}});
  expect(kickoffStats(data,full,"other",now).late).toBeUndefined();
});
test("Home notice summary uses the existing midnight boundary without changing any rows", async () => {
  const db=new PGlite();
  try {
    await db.exec(`create role mock_home_authenticated;
      create schema team_attendance_private;
      create function team_attendance_private.notice_window_start(as_of timestamptz) returns timestamptz language sql immutable as $$
        select case when as_of >= '2027-01-09 07:00:00+00' then timestamptz '2027-01-09 07:00:00+00'
        else timestamptz '2026-01-01 00:00:00+00' end
      $$;
      create table public.team_attendance_strikes(student_id integer,quantity integer,rescinded_at timestamptz,assigned_at timestamptz);
      revoke execute on function team_attendance_private.notice_window_start(timestamptz) from public;
      grant select on public.team_attendance_strikes to mock_home_authenticated;
      insert into public.team_attendance_strikes values (1,3,null,'2026-12-01'),(1,1,null,'2027-01-09 09:00:00+00');
      create function public.team_dashboard_context() returns jsonb language sql as $$
        select jsonb_build_object('strikes',(select coalesce(sum(quantity),0) from public.team_attendance_strikes where student_id=pr.id and rescinded_at is null))
        from (values (1)) pr(id)
      $$;`);
    const sql=readFileSync("supabase/migrations/20261210032000_hub_kickoff_notice_window.sql","utf8");
    await db.exec(sql);
    await db.exec(sql);
    const defs=await db.query<{d:string}>("select pg_get_functiondef('public.team_dashboard_context()'::regprocedure) d");
    expect(defs.rows[0].d).toContain("2027-01-09 00:00:00 America/Denver");
    expect(defs.rows[0].d).not.toContain("team_attendance_private.notice_window_start");
    await db.exec("set role mock_home_authenticated");
    const current=await db.query<{p:{strikes:number}}>("select public.team_dashboard_context() p");
    expect(current.rows[0].p.strikes).toBe(Date.now()<Date.parse("2027-01-09T07:00:00Z")?4:1);
    await db.exec("reset role");
    expect((await db.query("select count(*)::int c, sum(quantity)::int q from public.team_attendance_strikes")).rows).toEqual([{c:2,q:4}]);
  } finally { await db.close(); }
});
