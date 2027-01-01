import { expect, test, type Page } from "@playwright/test";
import type { Declaration } from "../src/attendance/shift-schedule-model";

const student = "00000000-0000-0000-0000-000000000001";
const staff = "00000000-0000-0000-0000-000000000002";
const other = "00000000-0000-0000-0000-000000000003";
const proposal: Declaration = {
  id:"proposal",student_id:student,commitment:"part_time",effective_week:"2027-01-11",
  shifts:[{day:6,start:540,end:960}],status:"pending",submitted_at:"2026-12-09T20:00:00Z",
  reviewed_at:null,decision:null,
};

async function fixture(page: Page, role: "student" | "mentor" | "admin_lead", own: Declaration[], team: Declaration[] = [], sessions: {id:string;title:string;starts_at:string;ends_at:string;phase:string}[] = [], reviewer = role === "mentor", reports: unknown[] | null = null) {
  const id = role === "student" ? student : staff;
  const manager = role !== "student", participant = role !== "mentor";
  const calls: { method:string; body:any }[] = [];
  await page.clock.setFixedTime(new Date("2026-12-09T20:00:00Z"));
  await page.addInitScript(({id,role}) => localStorage.setItem("4418-team-hub-auth",JSON.stringify({
    access_token:"test-token",refresh_token:"test-refresh",expires_at:4000000000,token_type:"bearer",
    user:{id,email:`${role}@test.invalid`,aud:"authenticated",user_metadata:{},app_metadata:{}},
  })),{id,role});
  await page.route("https://attendance-test.supabase.invalid/**",async route => {
    const url = new URL(route.request().url()), path = url.pathname.split("/").pop();
    const method = route.request().method(), body = route.request().postDataJSON();
    let json:unknown = [];
    if (path === "profiles") json = {id,display_name:"Synthetic user",role,active:true};
    else if (path === "team_attendance_policy_context") json = {
      user_id:id,can_read_team:manager,can_manage_meetings:manager,can_review:false,can_participate:participant,
      strike_year_start:null,warnings:[],people:[{id:student,name:"Alex Example",role:"student",positions:[]}],
    };
    else if (path === "notification_center") json = {unread:0,attention:[],items:[],has_more:false};
    else if (path === "team_dashboard_context") json = {name:"Synthetic user",role,admin:false,personal:{percent:null,strikes:0,pending:0},next_meeting:null,orders:[],finance:{allowed:false,approvals:0,school:0},attention:null,robot:null,inventory:null,announcements:[]};
    else if (path === "team_attendance_can_review_shifts") json = reviewer;
    else if (path === "team_attendance_weekly_shift_hours") {
      expect(body.team_view).toBe(manager && role === "mentor");
      expect(body.week).toBe("2026-12-07");
      json = reports ?? [{student_id:id,commitment:"part_time",target_minutes:600,credited_minutes:630,
        makeup_minutes:210,incomplete:0,unfinalized:0,meeting_count:3,state:"met"}];
    }
    else if (path === "team_attendance_season_plan_sessions") json = sessions;
    else if (path === "team_attendance_shift_declarations") {
      if (method === "GET") {
        const wanted = url.searchParams.get("student_id");
        expect(wanted === `eq.${id}` || (manager && wanted === `neq.${id}`)).toBe(true);
        json = wanted === `eq.${id}` ? own : team;
      } else {
        calls.push({method,body});
        if (method === "POST") {
          expect(participant).toBe(true);
          expect(Object.keys(body).sort()).toEqual(sessions.length ? ["commitment","effective_week","season_session_ids","shifts","student_id"] : ["commitment","effective_week","shifts","student_id"]);
          expect(body.student_id).toBe(id);
          const saved = {...proposal,...body,student_id:id};
          own.push(saved); json = saved;
        } else if (method === "PATCH") {
          expect(url.searchParams.get("status")).toBe("eq.pending");
          const row = [...own,...team].find(p => `eq.${p.id}` === url.searchParams.get("id"));
          expect(row).toBeTruthy();
          expect(body.status === "withdrawn" ? row!.student_id === id : manager && row!.student_id !== id).toBe(true);
          Object.assign(row!,body);
          json = [row];
        }
      }
    } else if (!["user","team_attendance_sync_my_rosters","team_attendance_roster","planning_my_work_context","pit_issues","team_meetings","team_attendance","team_meeting_members","team_attendance_strikes","team_attendance_history"].includes(path ?? "")) throw Error("Unexpected test request: " + path);
    return route.fulfill({json});
  });
  return calls;
}

test("student submits a private part-time proposal on a phone and can withdraw to edit", async ({page}) => {
  await page.setViewportSize({width:390,height:850});
  const calls = await fixture(page,"student",[]);
  await page.goto("/#attendance/shift-schedule");
  await expect(page.getByRole("heading",{name:"Shift schedule",exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Team review"})).toHaveCount(0);
  await page.getByRole("radio",{name:/Part-time/}).check();
  await expect(page.getByLabel("First week")).toHaveValue("2027-01-11");
  await expect(page.getByText(/Your schedule starts Saturday, Jan. 9 at kickoff/)).toBeVisible();
  for (const day of ["Wednesday", "Sunday"]) {
    await expect(page.getByRole("checkbox",{name:day,exact:true})).toHaveCount(0);
  }
  for (const day of ["Monday", "Tuesday", "Thursday", "Friday"]) {
    const checkbox = page.getByRole("checkbox",{name:day,exact:true});
    await checkbox.check();
    await expect(page.getByLabel(day + " start")).toHaveValue("17:30");
    await expect(page.getByLabel(day + " end")).toHaveValue("21:00");
    await checkbox.uncheck();
  }
  const saturday = page.getByRole("checkbox",{name:"Saturday",exact:true});
  await expect(saturday).toBeChecked();
  await expect(saturday).toBeDisabled();
  const summary = page.getByRole("status").filter({hasText:"planned"});
  const submit = page.getByRole("button",{name:"Submit for review"});
  await expect(summary).toContainText("7h of 10h");
  await expect(summary).toContainText("Pick at least 1 more weekday.");
  await expect(submit).toBeDisabled();
  expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.setViewportSize({width:320,height:850});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize({width:390,height:850});
  await page.getByRole("radio",{name:/Full-time/}).check();
  await expect(summary).toContainText("7h of 16h");
  await expect(summary).toContainText("Pick at least 3 more weekdays.");
  await page.getByRole("checkbox",{name:"Monday",exact:true}).check();
  await expect(summary).toContainText("Pick at least 2 more weekdays.");
  await page.getByRole("radio",{name:/Part-time/}).check();
  await expect(summary).toContainText("10h 30m of 10h");
  await expect(page.getByLabel("Saturday start")).toHaveValue("09:00");
  await expect(page.getByLabel("Saturday end")).toHaveValue("16:00");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button",{name:"Submit for review"}).click();
  await expect(page.getByRole("heading",{name:"Pending review · Part-time"})).toBeVisible();
  expect(calls).toEqual([{method:"POST",body:{student_id:student,commitment:"part_time",effective_week:"2027-01-11",shifts:[{day:1,start:1050,end:1260},...proposal.shifts]}}]);
  await page.getByText("Need to change this proposal?").click();
  await page.getByRole("button",{name:"Withdraw pending proposal"}).click();
  await expect(page.getByRole("heading",{name:"Submit a schedule"})).toBeVisible();
  await expect(page.getByLabel("Saturday start")).toHaveValue("09:00");
  expect(calls[1].body).toEqual({status:"withdrawn",decision:null});
});
test("mentor can review pending declarations without writing to attendance", async ({page}) => {
  const calls = await fixture(page,"mentor",[],[{...proposal}]);
  await page.goto("/#attendance/shift-schedule");
  await expect(page.getByRole("heading",{name:"Alex Example · Part-time"})).toBeVisible();
  await page.getByRole("button",{name:"Approve schedule"}).click();
  await expect(page.getByText("Schedule approved. Meeting rosters were not changed.")).toBeVisible();
  expect(calls).toEqual([{method:"PATCH",body:{status:"approved",decision:null}}]);
  await page.getByLabel("Declaration status").selectOption("approved");
  await expect(page.getByRole("heading",{name:"Alex Example · Part-time"})).toBeVisible();
});
test("dual-role Admin Lead reviews others but can't approve their own pending schedule", async ({page}) => {
  const calls = await fixture(page,"admin_lead",[{...proposal,student_id:staff,id:"own"}],
    [{...proposal,student_id:other}],[],true);
  await page.goto("/#attendance/shift-schedule");
  await expect(page.getByRole("heading",{name:"Pending review · Part-time"})).toBeVisible();
  await expect(page.getByRole("button",{name:"Approve schedule"})).toHaveCount(0);
  await page.getByRole("button",{name:"Team review"}).click();
  await page.getByLabel("Reason for requesting changes").selectOption("check_times");
  await page.getByRole("button",{name:"Request changes"}).click();
  await expect(page.getByText("Changes requested.",{exact:true})).toBeVisible();
  expect(calls).toEqual([{method:"PATCH",body:{status:"changes_requested",decision:"check_times"}}]);
});

test("student chooses actual weekday plus the locked Saturday on a phone", async ({page}) => {
  await page.setViewportSize({width:390,height:850});
  const calls=await fixture(page,"student",[],[],[
    {id:"mon",title:"Monday shop",starts_at:"2027-01-12T00:30:00Z",ends_at:"2027-01-12T04:30:00Z",phase:"build"},
    {id:"wed",title:"Wednesday special",starts_at:"2027-01-14T00:30:00Z",ends_at:"2027-01-14T04:00:00Z",phase:"build"},
    {id:"sun",title:"Sunday special",starts_at:"2027-01-17T16:00:00Z",ends_at:"2027-01-17T23:00:00Z",phase:"build"},
    {id:"sat",title:"Saturday shop",starts_at:"2027-01-16T16:00:00Z",ends_at:"2027-01-16T23:00:00Z",phase:"build"},
  ]);
  await page.goto("/#attendance/shift-schedule");
  await page.getByRole("radio",{name:/Part-time/}).check();
  await page.getByLabel("First week (choose a Monday)").fill("2027-01-11");
  await expect(page.getByRole("checkbox",{name:/Saturday shop/})).toBeDisabled();
  await expect(page.getByRole("checkbox",{name:/Saturday shop/})).toBeChecked();
  await expect(page.getByText(/Wednesday special|Sunday special/)).toHaveCount(0);
  const monday = page.getByRole("checkbox",{name:/Monday shop/});
  await expect(monday).toHaveAccessibleName(/5:30 PM to 9:30 PM/);
  await expect(page.getByRole("status").filter({hasText:"Pick at least 1 more weekday."})).toBeVisible();
  await monday.check();
  await expect(page.getByRole("status").filter({hasText:"11h of 10h"})).toBeVisible();
  await page.getByRole("button",{name:"Submit season schedule for review"}).click();
  await expect.poll(()=>calls[0]?.body?.season_session_ids).toEqual(["mon","sat"]);
});

for (const width of [320, 390, 768, 1280]) test(`recurring shift cards fit a ${width}px screen and reflect the weekly target`, async ({page}) => {
  await page.setViewportSize({width,height:900});
  const calls = await fixture(page,"student",[],[],[
    {id:"mon",title:"Monday shop",starts_at:"2027-01-12T00:30:00Z",ends_at:"2027-01-12T04:00:00Z",phase:"build"},
    {id:"thu",title:"Thursday shop",starts_at:"2027-01-15T00:30:00Z",ends_at:"2027-01-15T04:00:00Z",phase:"build"},
    {id:"sat",title:"Saturday shop",starts_at:"2027-01-16T16:00:00Z",ends_at:"2027-01-16T23:00:00Z",phase:"build"},
  ]);
  await page.goto("/#attendance/shift-schedule");
  await page.getByRole("radio",{name:/Part-time/}).check();
  await page.getByLabel("First week (choose a Monday)").fill("2027-01-11");
  const submit = page.getByRole("button",{name:"Submit season schedule for review"});
  await expect(submit).toBeDisabled();
  const monday = page.getByRole("checkbox",{name:/Monday shop/});
  await monday.focus();
  await monday.press("Space");
  await expect(monday).toBeChecked();
  await expect(page.getByRole("status").filter({hasText:"Target met"})).toContainText("10h 30m of 10h");
  await expect(page.locator("progress")).toHaveAttribute("value","600");
  await expect(submit).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(calls).toHaveLength(0);
});

test("ordinary Admin Lead submits a personal plan but has only meeting setup", async ({page}) => {
  const calls = await fixture(page,"admin_lead",[],[{...proposal,student_id:other}]);
  await page.goto("/#attendance/shift-schedule");
  await expect(page.getByText("Admin Leads also need to submit their own schedule.")).toBeVisible();
  await page.getByRole("button",{name:"Meeting setup",exact:true}).click();
  await expect(page.getByRole("button",{name:"Approve schedule"})).toHaveCount(0);
  await page.getByRole("button",{name:"My schedule"}).click();
  await page.getByRole("radio",{name:/Part-time/}).check();
  await page.getByRole("checkbox",{name:"Monday",exact:true}).check();
  await page.getByRole("button",{name:"Submit for review"}).click();
  await expect(page.getByRole("heading",{name:"Pending review · Part-time"})).toBeVisible();
  expect(calls[0].body.student_id).toBe(staff);
});

test("student sees their weekly total and makeup credit", async ({page}) => {
  await page.setViewportSize({width:390,height:850});
  await fixture(page,"student",[]);
  await page.goto("/#attendance/shift-schedule");
  await page.getByText("My weekly commitment hours",{exact:true}).click();
  await expect(page.getByRole("list",{name:"Your weekly hours"})).toContainText("10h 30m of 10h");
  await expect(page.getByText("7h on scheduled days · 3h 30m makeup",{exact:true})).toBeVisible();
  await expect(page.getByRole("progressbar",{name:"Weekly hours progress"})).toHaveAttribute("max","600");
});

test("student calendar shows own expected days, logged time and makeup options", async ({page}) => {
  await fixture(page,"student",[],[],[],false,[{student_id:student,commitment:"part_time",target_minutes:600,
    credited_minutes:420,makeup_minutes:0,incomplete:0,unfinalized:0,meeting_count:3,state:"in_progress",saturday:"upcoming",
    expected_meetings:[{id:"tue",title:"Tuesday shop",starts_at:"2026-12-09T00:30:00Z"},
      {id:"sat",title:"Saturday shop",starts_at:"2026-12-12T16:00:00Z"}],
    makeup_options:[{id:"thu",title:"Thursday shop",starts_at:"2026-12-11T00:30:00Z"}]}]);
  await page.goto("/#attendance/calendar");
  const summary = page.getByRole("region",{name:"This week’s attendance"});
  await expect(summary).toContainText("7h of 10h");
  await expect(summary).toContainText("Expected: Tue, Sat");
  await expect(summary).toContainText("Saturday: Upcoming");
  await expect(summary.getByRole("button",{name:"Thu · Thursday shop"})).toBeVisible();
  await expect(page.getByText("Attendance review queue")).toHaveCount(0);
});

test("mentor weekly report separates coverage and makeup and shows review flags", async ({page}) => {
  await fixture(page,"mentor",[],[],[],true,[{student_id:student,commitment:"part_time",target_minutes:600,
    credited_minutes:630,makeup_minutes:210,incomplete:1,unfinalized:0,meeting_count:3,state:"met",saturday:"recorded",
    scheduled_completed:2,scheduled_attended:1,pending_change:true,
    checkouts_to_review:[{id:"tue",title:"Tuesday shop",starts_at:"2026-12-09T00:30:00Z"}]}]);
  await page.goto("/#attendance/data");
  await page.getByText("Weekly commitment hours",{exact:true}).click();
  await expect(page.getByText(/1 of 2 finalized meeting slots covered/)).toBeVisible();
  await expect(page.getByText(/1 met target so far/)).toBeVisible();
  const queue = page.getByRole("region",{name:"Attendance review queue"});
  await expect(queue).toContainText("Alex Example");
  await expect(queue).toContainText("Shift change pending");
  await expect(queue).toContainText("Reached target with makeup hours");
  await expect(queue.getByRole("button",{name:"Tue · Tuesday shop"})).toBeVisible();
});


test("one weekday card covers split sessions once; minimum picks whole actual days, and a withdrawn season proposal keeps them", async ({page}) => {
  await page.setViewportSize({width:390,height:850});
  const calls = await fixture(page,"student",[],[],[
    {id:"mon1",title:"Monday early shop",starts_at:"2027-01-12T00:30:00Z",ends_at:"2027-01-12T03:00:00Z",phase:"build"},
    {id:"mon2",title:"Monday late shop",starts_at:"2027-01-12T02:00:00Z",ends_at:"2027-01-12T04:00:00Z",phase:"build"},
    {id:"thu",title:"Thursday shop",starts_at:"2027-01-15T00:30:00Z",ends_at:"2027-01-15T04:30:00Z",phase:"build"},
    {id:"sat",title:"Saturday shop",starts_at:"2027-01-16T16:00:00Z",ends_at:"2027-01-16T23:00:00Z",phase:"build"},
    {id:"travel",title:"Competition travel",starts_at:"2027-01-13T00:30:00Z",ends_at:"2027-01-13T04:30:00Z",phase:""},
  ]);
  await page.goto("/#attendance/shift-schedule");
  await page.getByRole("radio",{name:/Part-time/}).check();
  const monday=page.getByRole("checkbox",{name:/Monday early shop.*Monday late shop/});
  await expect(monday).toHaveCount(1);
  await expect(page.getByText("Competition travel")).toHaveCount(0);
  await page.getByRole("button",{name:"Pick minimum days"}).click();
  await expect(monday).toBeChecked();
  await expect(page.getByRole("checkbox",{name:/Thursday shop/})).not.toBeChecked();
  await expect(page.getByRole("status").filter({hasText:"Target met"})).toContainText("10h 30m of 10h");
  await page.getByRole("button",{name:"Clear weekdays"}).click();
  await expect(monday).not.toBeChecked();
  await expect(page.getByRole("checkbox",{name:/Saturday shop/})).toBeChecked();
  await monday.check();
  await page.getByRole("button",{name:"Submit season schedule for review"}).click();
  await expect(page.getByRole("heading",{name:"Pending review · Part-time"})).toBeVisible();
  expect(calls[0].body.season_session_ids).toEqual(["mon1","mon2","sat"]);
  await page.getByText("Need to change this proposal?").click();
  await page.getByRole("button",{name:"Withdraw pending proposal"}).click();
  await expect(monday).toBeChecked();
  await expect(page.getByRole("status").filter({hasText:"Target met"})).toContainText("10h 30m of 10h");
});
