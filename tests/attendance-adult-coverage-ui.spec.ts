import { test, expect, type Page } from "@playwright/test";
const testId = "00000000-0000-0000-0000-000000000001";
const meetings = [
  {id:"meeting-one",title:"Build night",starts_at:"2027-01-11T00:30:00Z",ends_at:"2027-01-11T04:00:00Z",status:"draft"},
  {id:"meeting-two",title:"Saturday build",starts_at:"2027-01-16T16:00:00Z",ends_at:"2027-01-16T23:00:00Z",status:"draft"},
];
async function mock(page: Page, role: "mentor"|"student") {
  let mentors: {name:string, mine:boolean,availability:string}[] = [];
  let parents: {id:string,name:string,availability:string}[] = [];
  const writes: string[] = [];
  await page.clock.setFixedTime(new Date("2026-12-09T20:00:00Z"));
  await page.addInitScript(({id,role}) => localStorage.setItem("4418-team-hub-auth",JSON.stringify({
    access_token:"test-token",refresh_token:"test-refresh",expires_at:4000000000,token_type:"bearer",
    user:{id,email:`${role}@test.invalid`,aud:"authenticated",user_metadata:{},app_metadata:{}},
  })),{id:testId,role});
  await page.route("https://attendance-test.supabase.invalid/**", async route => {
    const path = new URL(route.request().url()).pathname.split("/").pop();
    const body = route.request().postDataJSON();
    const isMentor = role === "mentor";
    let json: unknown = [];
    if (path === "profiles") json = {id:testId,display_name:"Mock Mentor",role,active:true};
    else if (path === "team_attendance_policy_context") json = {
      user_id:testId,can_read_team:isMentor,can_manage_meetings:isMentor,can_review:isMentor,can_participate:!isMentor,
      strike_year_start:null,warnings:[],people:[],
    };
    else if (path === "notification_center") json = {unread:0,attention:[],items:[],has_more:false};
    else if (path === "team_dashboard_context") json = {name:"Synthetic user",role,admin:false,personal:{percent:null,strikes:0,pending:0},next_meeting:null,orders:[],finance:{allowed:false,approvals:0,school:0},attention:null,robot:null,inventory:null,announcements:[]};
    else if (path === "team_meetings") json = meetings.map(m => ({...m,meeting_type:"other",requirement:"optional",check_in_open:false}));
    else if (path === "team_attendance_adult_coverage") {
      expect(isMentor).toBe(true);
      json = body.meeting === "meeting-one" ? {mentors,parents} : {mentors:[],parents:[]};
    } else if (path === "team_attendance_set_mentor_coverage") {
      expect(body).toEqual({meeting:"meeting-one",new_availability:"confirmed"});
      mentors = [{name:"Mock Mentor",mine:true,availability:"confirmed"}];
      writes.push("mentor"); json = null;
    } else if (path === "team_attendance_set_parent_coverage") {
      expect(body.meeting).toBe("meeting-one");
      parents = body.volunteer ? [{id:"parent",name:body.volunteer,availability:body.new_availability}] : [];
      writes.push(body.entry ? body.volunteer ? "edit" : "remove" : "add"); json = null;
    }
    await route.fulfill({json});
  });
  return writes;
}

test("mentor schedules coverage and manually adds, edits and removes a parent volunteer", async ({page}) => {
  await page.setViewportSize({width:390,height:850});
  const writes = await mock(page,"mentor");
  await page.goto("/#attendance/adult-coverage");
  await expect(page.getByRole("heading",{name:"Adult coverage"})).toBeVisible();
  await page.getByLabel("My availability").selectOption("confirmed");
  await page.getByRole("button",{name:"Save my availability"}).click();
  await expect(page.getByText("Mock Mentor (you) · Confirmed")).toBeVisible();
  await page.getByLabel("Volunteer name").fill("Example Parent");
  await page.getByRole("button",{name:"Add volunteer"}).click();
  await expect(page.getByText("Example Parent · Tentative")).toBeVisible();
  await page.getByRole("button",{name:"Edit Example Parent"}).click();
  await page.getByLabel("Volunteer status").selectOption("confirmed");
  await page.getByRole("button",{name:"Save volunteer"}).click();
  await expect(page.getByText("Example Parent · Confirmed")).toBeVisible();
  await page.getByRole("button",{name:"Edit Example Parent"}).click();
  await page.getByRole("button",{name:"Remove volunteer"}).click();
  await expect(page.getByText("Volunteer removed.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Edit Example Parent"})).toHaveCount(0);
  await page.getByLabel("Meeting",{exact:true}).selectOption("meeting-two");
  await expect(page.getByLabel("My availability")).toHaveValue("");
  expect(writes).toEqual(["mentor","add","edit","remove"]);
});
test("student opening the direct URL has no coverage tab or editor", async ({page}) => {
  await mock(page,"student");
  await page.goto("/#attendance/adult-coverage");
  await expect(page.getByRole("heading",{name:"Meeting calendar"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Adult coverage"})).toHaveCount(0);
  await expect(page.getByLabel("Volunteer name")).toHaveCount(0);
});
