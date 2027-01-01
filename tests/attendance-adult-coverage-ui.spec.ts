import { test, expect, type Page } from "@playwright/test";
const testId = "00000000-0000-0000-0000-000000000001";
const meetings = [
  {id:"kickoff",title:"Kickoff",starts_at:"2027-01-09T16:00:00Z",ends_at:"2027-01-09T23:00:00Z",status:"draft"},
  {id:"meeting-one",title:"Build night",starts_at:"2027-01-12T00:30:00Z",ends_at:"2027-01-12T04:00:00Z",status:"draft"},
  {id:"meeting-two",title:"Friday build",starts_at:"2027-01-16T00:30:00Z",ends_at:"2027-01-16T04:00:00Z",status:"draft"},
  {id:"meeting-three",title:"Saturday build",starts_at:"2027-01-16T16:00:00Z",ends_at:"2027-01-16T23:00:00Z",status:"draft"},
  {id:"future",title:"Later build",starts_at:"2027-01-19T00:30:00Z",ends_at:"2027-01-19T04:00:00Z",status:"draft"},
];
async function mock(page: Page, role: "mentor"|"student", failOnce = false) {
  const mentors: Record<string,{name:string,mine:boolean,availability:string}[]> = {"meeting-two":[{name:"Other Mentor",mine:false,availability:"confirmed"}]};
  const parents: Record<string,{id:string,name:string,availability:string}[]> = {};
  const writes: {meeting:string,value:string|null}[] = [];
  const parentWrites: string[] = [];
  await page.clock.setFixedTime(new Date("2027-01-09T20:00:00Z"));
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
      json = {mentors:mentors[body.meeting]??[],parents:parents[body.meeting]??[]};
    } else if (path === "team_attendance_set_mentor_coverage") {
      expect(isMentor).toBe(true);
      if(failOnce&&body.meeting==="meeting-three"){failOnce=false;await route.fulfill({status:400,json:{code:"22023",message:"synthetic failure"}});return;}
      mentors[body.meeting] = [...(mentors[body.meeting]??[]).filter(m=>!m.mine), ...(body.new_availability?[{name:"Mock Mentor",mine:true,availability:body.new_availability}]:[])];
      writes.push({meeting:body.meeting,value:body.new_availability}); json = null;
    } else if (path === "team_attendance_set_parent_coverage") {
      expect(isMentor).toBe(true);
      expect(body.meeting).toBe("meeting-one");
      parents[body.meeting] = body.volunteer ? [{id:"parent",name:body.volunteer,availability:body.new_availability}] : [];
      parentWrites.push(body.entry ? body.volunteer ? "edit" : "remove" : "add"); json = null;
    }
    await route.fulfill({json});
  });
  return {writes,parentWrites};
}
const monday = "Mon, Jan 11 Build night availability";
const friday = "Fri, Jan 15 Friday build availability";
const saturday = "Sat, Jan 16 Saturday build availability";

test("weekend defaults to next week; mentors set multiple meetings and review saved coverage", async ({page}) => {
  const {writes} = await mock(page,"mentor");
  await page.goto("/#attendance/adult-coverage");
  await expect(page.getByRole("heading",{name:"Adult coverage"})).toBeVisible();
  await expect(page.getByText("Jan 11, 2027 – Jan 17, 2027")).toBeVisible();
  await page.getByRole("button",{name:"Coverage dashboard",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Weekly coverage dashboard"})).toBeVisible();
  await expect(page.getByRole("region",{name:"Fri, Jan 15 Friday build coverage"}).getByText("Other Mentor")).toBeVisible();
  await expect(page.getByRole("region",{name:"Mon, Jan 11 Build night coverage"}).getByText("No mentor responses yet.")).toBeVisible();
  await page.getByRole("button",{name:"My week",exact:true}).click();
  await page.getByRole("group",{name:monday}).getByRole("button",{name:"Going",exact:true}).click();
  await page.getByRole("group",{name:saturday}).getByRole("button",{name:"Going",exact:true}).click();
  await expect(page.getByRole("button",{name:"Next week",exact:true})).toBeDisabled();
  await expect(page.getByText("2 unsaved",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Save my week"}).click();
  await expect(page.getByText("Saved availability for 2 meetings.")).toBeVisible();
  await page.getByRole("button",{name:"Coverage dashboard",exact:true}).click();
  await expect(page.getByRole("region",{name:"Mon, Jan 11 Build night coverage"}).getByText("Mock Mentor (you)")).toBeVisible();
  await expect(page.getByRole("region",{name:"Sat, Jan 16 Saturday build coverage"}).getByText("1 confirmed",{exact:true})).toBeVisible();
  expect(writes).toHaveLength(2); expect(writes).toContainEqual({meeting:"meeting-one",value:"confirmed"}); expect(writes).toContainEqual({meeting:"meeting-three",value:"confirmed"});
  await page.getByRole("button",{name:"My week",exact:true}).click();
  await expect(page.getByRole("group",{name:friday}).getByRole("button",{name:"Not set"})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("button",{name:"Next week",exact:true}).click();
  await expect(page.getByRole("group",{name:"Mon, Jan 18 Later build availability"})).toBeVisible();
  await page.getByRole("button",{name:"Previous week",exact:true}).click();
  await expect(page.getByRole("group",{name:monday}).getByRole("button",{name:"Going",exact:true})).toHaveAttribute("aria-pressed","true");
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:850});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  }
  await page.setViewportSize({width:390,height:850});
  await page.screenshot({path:"test-results/attendance-weekly-mentor-mobile.png",fullPage:true});
  await page.getByRole("button",{name:"Coverage dashboard",exact:true}).click();
  await page.screenshot({path:"test-results/attendance-weekly-mentor-dashboard-mobile.png",fullPage:true});
  await page.setViewportSize({width:1280,height:850});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(1281);
  await page.screenshot({path:"test-results/attendance-weekly-mentor-dashboard-desktop.png",fullPage:true});
});

test("partial write failure retains retry and never claims failed meeting saved",async({page})=>{
  const {writes}=await mock(page,"mentor",true);
  await page.goto("/#attendance/adult-coverage");
  await page.getByRole("group",{name:monday}).getByRole("button",{name:"Going",exact:true}).click();
  await page.getByRole("group",{name:saturday}).getByRole("button",{name:"Going",exact:true}).click();
  await page.getByRole("button",{name:"Save my week"}).click();
  await expect(page.getByText("Saved availability for 1 meeting.")).toBeVisible();
  await expect(page.getByRole("alert").filter({hasText:"Couldn't save Sat, Jan 16 Saturday build"})).toBeVisible();
  await expect(page.getByText("1 unsaved",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Coverage dashboard",exact:true}).click();
  await expect(page.getByRole("region",{name:"Sat, Jan 16 Saturday build coverage"}).getByText("0 confirmed",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"My week",exact:true}).click();
  await page.getByRole("button",{name:"Save my week"}).click();
  await page.getByRole("button",{name:"Coverage dashboard",exact:true}).click();
  await expect(page.getByRole("region",{name:"Sat, Jan 16 Saturday build coverage"}).getByText("1 confirmed",{exact:true})).toBeVisible();
  expect(writes).toEqual([{meeting:"meeting-one",value:"confirmed"},{meeting:"meeting-three",value:"confirmed"}]);
});

test("mentor still manually adds, edits and removes a parent volunteer", async ({page}) => {
  const {parentWrites}=await mock(page,"mentor");
  await page.goto("/#attendance/adult-coverage");
  await page.getByRole("button",{name:"Parent volunteers",exact:true}).click();
  await page.getByLabel("Volunteer name").fill("Example Parent");
  await page.getByRole("button",{name:"Add volunteer"}).click();
  await expect(page.getByText("Example Parent · Tentative")).toBeVisible();
  await page.getByRole("button",{name:"Edit Example Parent"}).click();
  await page.getByLabel("Volunteer status").selectOption("confirmed");
  await page.getByRole("button",{name:"Save volunteer"}).click();
  await expect(page.getByText("Example Parent · Confirmed")).toBeVisible();
  await page.getByRole("button",{name:"Coverage dashboard",exact:true}).click();
  await expect(page.getByRole("region",{name:"Mon, Jan 11 Build night coverage"}).getByText(/1 parent volunteer confirmed/)).toBeVisible();
  await page.getByRole("button",{name:"Parent volunteers",exact:true}).click();
  await page.getByRole("button",{name:"Edit Example Parent"}).click();
  await page.getByRole("button",{name:"Remove volunteer"}).click();
  await expect(page.getByText("Volunteer removed.")).toBeVisible();
  await expect(page.getByRole("button",{name:"Edit Example Parent"})).toHaveCount(0);
  await page.getByLabel("Meeting",{exact:true}).selectOption("meeting-two");
  await expect(page.getByLabel("Volunteer name")).toHaveValue("");
  expect(parentWrites).toEqual(["add","edit","remove"]);
});
test("student opening the direct URL has no coverage tab or editor", async ({page}) => {
  await mock(page,"student");
  await page.goto("/#attendance/adult-coverage");
  await expect(page.getByRole("heading",{name:"Meeting calendar"})).toBeVisible();
  await expect(page.getByRole("link",{name:"Adult coverage"})).toHaveCount(0);
  await expect(page.getByLabel("Volunteer name")).toHaveCount(0);
});
