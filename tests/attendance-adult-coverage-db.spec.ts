import { PGlite } from "@electric-sql/pglite";
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const id = (i: number) => "00000000-0000-0000-0000-" + String(i).padStart(12,"0");
test("coverage lives in private tables and mentors can only change their own availability", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated;
      create schema auth; grant usage on schema auth to authenticated;
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
      create table public.profiles(id uuid primary key, display_name text, role text, active boolean);
      insert into public.profiles values
        ('${id(1)}','Mentor A','mentor',true), ('${id(2)}','Mentor B','mentor',true),
        ('${id(3)}','Student','student',true), ('${id(4)}','Mentor C','mentor',false), ('${id(5)}','Admin Lead','admin_lead',true);
      create table public.team_meetings(id uuid primary key, ends_at timestamptz not null, status text not null);
      insert into public.team_meetings values ('${id(11)}', now()+interval '1 day','draft'),
        ('${id(12)}', now()+interval '2 days','draft'), ('${id(13)}',now()+interval '3 days','closed');
      create schema team_attendance_private; revoke all on schema team_attendance_private from public;
      grant usage on schema team_attendance_private to authenticated;
      create function team_attendance_private.role() returns text language sql stable security definer set search_path='' as $$
        select role from public.profiles where id=auth.uid() and active $$;
    `);
    await db.exec(readFileSync("supabase/migrations/20261212005000_attendance_adult_coverage.sql","utf8"));
    const as = (i:number, role = "authenticated") =>
      db.exec(`reset role; select set_config('test.uid','${id(i)}',false); set role ${role};`);
    const read = async (meeting = id(11)) => (await db.query<{data:any}>(
      "select public.team_attendance_adult_coverage($1) as data",[meeting])).rows[0].data;
    const mentor = (state:string|null, meeting = id(11)) => db.query(
      "select public.team_attendance_set_mentor_coverage($1,$2)",[meeting,state]);
    const parent = (entry:string|null, name:string|null, state:string|null, meeting = id(11)) => db.query(
      "select public.team_attendance_set_parent_coverage($1,$2,$3,$4)",[meeting,entry,name,state]);
    for (const who of [3,4,5]) {
      await as(who);
      await expect(read()).rejects.toMatchObject({code:"42501"});
      await expect(mentor("confirmed")).rejects.toMatchObject({code:"42501"});
      await expect(parent(null,"Private Example","tentative")).rejects.toMatchObject({code:"42501"});
    }
    await as(0,"anon");
    await expect(read()).rejects.toMatchObject({code:"42501"});
    await as(1);
    await expect(db.query("select * from team_attendance_private.parent_coverage")).rejects.toMatchObject({code:"42501"});
    await mentor("confirmed");
    await parent(null,"  Parent Example  ","tentative");
    const first = await read();
    expect(first.mentors).toEqual([{name:"Mentor A",availability:"confirmed",mine:true}]);
    expect(first.parents).toEqual([{id:expect.any(String),name:"Parent Example",availability:"tentative"}]);
    await expect(parent(null,"parent example","confirmed")).rejects.toMatchObject({code:"23505"});
    await as(2);
    await mentor("unavailable");
    const entry = first.parents[0].id;
    await expect(parent(entry,null,null,id(12))).rejects.toMatchObject({code:"P0002"});
    await expect(mentor("confirmed",id(13))).rejects.toMatchObject({code:"22023"});
    await parent(entry,"Parent Example","confirmed");
    expect(await read()).toEqual({
      mentors:[{name:"Mentor A",availability:"confirmed",mine:false},{name:"Mentor B",availability:"unavailable",mine:true}],
      parents:[{id:entry,name:"Parent Example",availability:"confirmed"}],
    });
    await mentor(null);
    await parent(entry,null,null);
    expect(await read()).toEqual({mentors:[{name:"Mentor A",availability:"confirmed",mine:false}],parents:[]});
    expect(await read(id(12))).toEqual({mentors:[],parents:[]});
  } finally { await db.close(); }
});
