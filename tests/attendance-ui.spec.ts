import { noticeTimeInput } from "../src/attendance/notice-time";
import { buildAttendanceTiming } from "../src/attendance/attendanceTiming";
import { test, expect, type Page, type Route } from "@playwright/test";
import { summary, strikeAction, meetingState, attendanceDuration, checkInControls, noticeTiming, type Data } from "../src/attendance/service";
import { buildAttendanceData, canSeeAttendanceData, mountainDate, rate } from "../src/attendance/dataDashboard";
const student = "00000000-0000-0000-0000-000000000001";
const lead = "00000000-0000-0000-0000-000000000003";
function fixture(): Data {
  return {
    meetings: [
      {
        id: "m1",
        title: "Preseason build",
        meeting_type: "preseason",
        starts_at: "2026-09-10T17:00:00Z",
        ends_at: "2026-09-10T19:00:00Z",
        late_minutes: 10,
        requirement: "registered",
        status: "open",
        check_in_open: true,
        code_expires_at: "2026-09-10T18:00:00Z",
        version: 1,
      },
    ],
    attendance: [
      {
        id: "a1",
        meeting_id: "m1",
        student_id: student,
        physical_status: "pending",
        review_status: "none",
        checked_in_at: null,
        left_at: null,
        notice_at: null,
        notice_reason: "",
        review_reason: "",
        reviewed_at: null,
        reviewed_by: null,
        version: 1,
      },
    ],
    snapshots: [
      {
        meeting_id: "m1",
        student_id: student,
        required: true,
        member_status: "registered",
        team_area: "Build",
      },
    ],
    strikes: [],
    history: [],
    members: [
      {
        student_id: student,
        display_name: "Alex Student",
        member_status: "registered",
        team_area: "Build",
      },
    ],
  };
}
// This strict synthetic RPC mirrors the write boundary instead of silently
// accepting arbitrary payloads. It deliberately does not call frontend helpers.
function editMeetingFixture(data: Data, p: Record<string, any>, canManage: boolean, now: number) {
  const fail = (error: string) => ({ error });
  if (!canManage) return fail("Leadership access required");
  const allowed = ["meeting_id", "version", "title", "meeting_type", "starts_at", "ends_at", "acknowledge_schedule_change", "required_student_ids", "expected_required_student_ids", "acknowledge_roster_change"];
  if (!p || Object.keys(p).some(key => !allowed.includes(key))) return fail("Unsupported meeting edit field");
  if (["meeting_id", "version", "title", "meeting_type", "starts_at", "ends_at"].some(key => !(key in p))) return fail("Meeting details and version are required");
  const m = data.meetings.find(row => row.id === p.meeting_id);
  if (!m) return fail("Meeting not found");
  const current = data.snapshots.filter(row => row.meeting_id === m.id && row.required).map(row => row.student_id).sort();
  const equal = (a: string[], b: string[]) => JSON.stringify(a) === JSON.stringify(b);
  const hasRoster = "required_student_ids" in p;
  if ((!hasRoster && ("expected_required_student_ids" in p || "acknowledge_roster_change" in p)) || hasRoster !== ("expected_required_student_ids" in p)) return fail("Required roster and expected required roster are required together");
  for (const key of ["required_student_ids", "expected_required_student_ids"]) {
    if (key in p && (!Array.isArray(p[key]) || p[key].some((id: unknown) => typeof id !== "string") || new Set(p[key]).size !== p[key].length)) return fail("Required participant IDs must be an array of unique IDs");
  }
  const target: string[] = hasRoster ? [...p.required_student_ids].sort() : current;
  const rosterChanged = !equal(target, current);
  const starts = Date.parse(p.starts_at), ends = Date.parse(p.ends_at);
  if (!p.title.trim() || p.title.trim().length > 150) return fail("Enter a title of 1–150 characters");
  if (!["offseason", "preseason", "other"].includes(p.meeting_type)) return fail("Choose a meeting type");
  if (!Number.isFinite(starts) || !Number.isFinite(ends) || ends <= starts) return fail("End time must be after a valid start time");
  const scheduleChanged = starts !== Date.parse(m.starts_at) || ends !== Date.parse(m.ends_at);
  if (p.title.trim() === m.title && p.meeting_type === m.meeting_type && !scheduleChanged && !rosterChanged) return { id: m.id, version: m.version, changed: false };
  if (p.version !== m.version) return fail("Meeting changed. Refresh and reload the latest meeting before saving.");
  if (hasRoster && !equal([...p.expected_required_student_ids].sort(), current)) return fail("Required roster changed. Refresh and reload the latest meeting before saving.");
  if (m.status === "finalized" || now >= Date.parse(m.starts_at)) return fail("This meeting has started or attendance is complete. Meeting details can only be edited before it starts");
  const recorded = (id: string) => data.attendance.some(a => a.meeting_id === m.id && a.student_id === id && (a.checked_in_at || a.left_at || a.physical_status !== "pending" || a.reviewed_at || a.reviewed_by || a.review_reason.trim() || ["excused", "denied"].includes(a.review_status))) || data.strikes.some(s => s.meeting_id === m.id && s.student_id === id);
  if (scheduleChanged) {
    if (starts <= now) return fail("A rescheduled meeting must start in the future");
    if (data.attendance.some(a => a.meeting_id === m.id && recorded(a.student_id)) || data.strikes.some(s => s.meeting_id === m.id)) return fail("Recorded attendance or reviewed decisions lock this schedule; title and type can still be edited");
    if (p.acknowledge_schedule_change !== true) return fail("Review and acknowledge the schedule change");
  }
  if (rosterChanged) {
    if (p.acknowledge_roster_change !== true) return fail("Review and acknowledge the required roster change");
    for (const id of new Set([...current, ...target])) {
      if (current.includes(id) === target.includes(id)) continue;
      if (!data.members.some(member => member.student_id === id && member.member_status !== "inactive")) return fail("Active Attendance participant required");
      if (data.snapshots.some(row => row.meeting_id === m.id && row.student_id === id) && !data.attendance.some(row => row.meeting_id === m.id && row.student_id === id)) return fail("Attendance record is missing. Refresh before editing the required roster");
      if (recorded(id) || data.attendance.some(a => a.meeting_id === m.id && a.student_id === id && (a.notice_at || a.notice_type || a.notice_reason.trim() || a.expected_at || a.review_status === "pending"))) return fail("Attendance requests, recorded attendance, reviewed decisions, or strikes lock this participant");
    }
  }
  // Validate every affected row before any writes, including combined edits.
  if (rosterChanged) {
    for (const snapshot of data.snapshots.filter(row => row.meeting_id === m.id)) {
      const required = target.includes(snapshot.student_id);
      if (snapshot.required === required) continue;
      snapshot.required = required;
      const attendance = data.attendance.find(row => row.meeting_id === m.id && row.student_id === snapshot.student_id)!;
      const status = required ? "none" : "not_required";
      if (!attendance.notice_at && ["none", "not_required"].includes(attendance.review_status) && attendance.review_status !== status) {
        attendance.review_status = status; attendance.version++;
      }
    }
    for (const id of target) if (!data.snapshots.some(row => row.meeting_id === m.id && row.student_id === id)) {
      const member = data.members.find(row => row.student_id === id)!;
      data.snapshots.push({ meeting_id: m.id, student_id: id, required: true, member_status: member.member_status, team_area: member.team_area });
      data.attendance.push({ id: `added-${id}`, meeting_id: m.id, student_id: id, physical_status: "pending", review_status: "none", checked_in_at: null, left_at: null, notice_at: null, notice_reason: "", review_reason: "", reviewed_at: null, reviewed_by: null, version: 1 });
    }
    m.requirement = target.length ? "selected" : "optional";
  }
  Object.assign(m, { title: p.title.trim(), meeting_type: p.meeting_type, starts_at: p.starts_at, ends_at: p.ends_at, version: m.version + 1 });
  if (scheduleChanged) { m.check_in_open = false; m.code_expires_at = null; }
  return { id: m.id, version: m.version, changed: true };
}
// Default mentor fixture represents an assigned lead coach; denial tests provide
// an explicit can_review_requests:false policy for ordinary mentors.
async function mock(page: Page, role = "student", options: { active?: boolean; configure?: (data: Data, userId: string) => void } = {}) {
  await page.clock.setFixedTime(new Date("2026-09-10T17:10:00Z"));
  const data = fixture(),
    calls: any[] = [];
  const user = {
    id: role === "student" ? student : lead,
    email: `${role}@test.invalid`,
    app_metadata: {},
    user_metadata: {},
    aud: "authenticated",
    created_at: "2026-01-01T00:00:00Z",
  };
  options.configure?.(data, user.id);
  const ownAttendance = (meetingId: string) => {
    const attendance = data.attendance.find(a => a.meeting_id === meetingId && a.student_id === user.id);
    if (!attendance) throw new Error(`No synthetic attendance for ${user.id} at ${meetingId}`);
    return attendance;
  };
  await page.addInitScript(
    ({ user }) =>
      localStorage.setItem(
        "4418-team-hub-auth",
        JSON.stringify({
          access_token: "test-token",
          refresh_token: "test-refresh",
          expires_at: 4000000000,
          token_type: "bearer",
          user,
        }),
      ),
    { user },
  );
  const handleRequest = async (route: Route) => {
      const path = new URL(route.request().url()).pathname;
      const body = route.request().postDataJSON();
      let result: unknown = [];
      if (path.endsWith("/profiles"))
        result = {
          id: user.id,
          display_name: role === "student" ? "Alex Student" : "Lee Lead",
          role,
          active: options.active ?? true,
        };
      else if (path === "/rest/v1/rpc/team_attendance_sync_my_rosters") { expect(body).toEqual({}); result = {added:0}; }
      else if (path === "/rest/v1/rpc/notification_center") result = { unread: 0, attention: [], items: [], has_more: false };
      else if (path === "/rest/v1/rpc/planning_my_work_context") result = {user_id:user.id,season_id:null,seasons:[],boards:[],tasks:[]};
      else if (path === "/rest/v1/pit_issues") return route.fulfill({json:[],headers:{"content-range":"*/0","access-control-expose-headers":"content-range"}});
      else if (path.endsWith("/team_dashboard_context")) result = {name:'Team member',role,admin:false,personal:{percent:null,strikes:0,pending:0},next_meeting:null,orders:[],finance:{allowed:false,approvals:0,school:0},attention:null,robot:null,inventory:null,announcements:[]};
      else if (path === "/rest/v1/team_attendance_shift_declarations") {
        const request = route.request();
        const query = new URL(request.url()).searchParams;
        expect(request.method()).toBe("GET");
        expect(query.get("student_id")).toBe(`eq.${user.id}`);
        expect(query.get("effective_week")).toBe("gte.2027-01-11");
        expect(query.get("select")).toBe("status,effective_week,kickoff_start,submitted_at,season_session_ids");
        result = [];
      }
      else if (path.endsWith("/team_attendance_outreach_summary")) result={goal:{target_hours:10,version:1},available_years:[2026,2025],period:{start_year:body.period_start_year??2026,current_start_year:2026,start_date:`${body.period_start_year??2026}-05-01`,end_date:`${(body.period_start_year??2026)+1}-04-30`,time_zone:'America/Denver'},can_configure:['mentor','admin'].includes(role),members:(role==='student'?data.members.filter(m=>m.student_id===user.id):data.members).map(m=>({student_id:m.student_id,display_name:m.display_name,hours:2.5,missing_checkouts:1}))};
      else if (path.endsWith("/team_attendance_policy_context")) result = data.policy || {user_id:user.id,can_review:role==="mentor",can_review_requests:role==="mentor",can_read_team:role!=="student",can_manage_meetings:role!=="student",can_start_year:role==="mentor",strike_year_start:null,people:[],warnings:[]};
      else if (path.endsWith("/team_attendance_weekly_shift_hours")) {
        expect(body.week).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        if (body.team_view) expect(["mentor","admin","admin_lead"]).toContain(role);
        result = [];
      }
      else if (path.endsWith("/team_meetings")) result = data.meetings;
      else if (path.endsWith("/team_attendance")) result = data.attendance;
      else if (path.endsWith("/team_meeting_members")) result = data.snapshots;
      else if (path.endsWith("/team_attendance_strikes")) result = data.strikes;
      else if (path.endsWith("/team_attendance_history")) {
        const query = new URL(route.request().url()).searchParams;
        if (query.get("select") === "meeting_id,performed_at") {
          expect(["mentor", "admin_lead", "admin"]).toContain(role);
          expect(query.get("entity")).toBe("eq.team_meetings");
          expect(query.get("action")).toBe("eq.UPDATE");
          expect(query.get("student_id")).toBe("is.null");
          expect(query.get("before_data->>check_in_open")).toBe("eq.false");
          expect(query.get("after_data->>check_in_open")).toBe("eq.true");
          result = data.history.filter(row => row.entity === "team_meetings" && row.action === "UPDATE"
            && row.student_id === null && (row.before_data as { check_in_open?: boolean })?.check_in_open === false
            && (row.after_data as { check_in_open?: boolean })?.check_in_open === true)
            .map(({ meeting_id, performed_at }) => ({ meeting_id, performed_at }));
        } else result = data.history;
      }
      else if (path.endsWith("/team_attendance_roster")) result = data.members;
      else if (path.endsWith("/team_attendance_check_in")) {
        calls.push(body);
        if (body.code !== "123456") result = { error: "Invalid meeting code" };
        else {
          const attendance = ownAttendance(body.meeting_id);
          attendance.physical_status = "present";
          attendance.checked_in_at = "2026-09-10T17:03:00Z";
          result = { message: "Checked in" };
        }
      } else if (path.endsWith("/team_attendance_check_out")) {
        calls.push(body);
        const attendance = ownAttendance(body.meeting_id);
        const stamp = await page.evaluate(()=>Date.now());
        const meeting = data.meetings.find(m=>m.id===body.meeting_id)!;
        if (!attendance.left_at) {
          if (stamp>=Date.parse(meeting.ends_at)+30*60_000 || !attendance.checked_in_at) throw new Error("Check-out unavailable");
          attendance.left_at = new Date(stamp).toISOString();
          if (stamp<Date.parse(meeting.ends_at)) attendance.physical_status = "left_early";
        }
        attendance.version++;
        result = { message: "Check-out recorded" };
      } else if (path.endsWith("/team_attendance_request")) {
        calls.push(body);
        const attendance = ownAttendance(body.p.meeting_id);
        if (body.p.version !== attendance.version) result = { error: "Attendance changed. Refresh and try again." };
        else {
          attendance.version++;
          attendance.notice_at = "2026-09-09T15:00:00Z";
          attendance.notice_reason = body.p.reason;
          attendance.notice_type = body.p.notice_type;
          attendance.expected_at = body.p.expected_at;
          attendance.review_status = "pending";
          attendance.review_reason = "";
          attendance.reviewed_by = null;
          attendance.reviewed_at = null;
          result = null;
        }
      } else if (path.endsWith("/team_attendance_create_batch")) {
        calls.push(body);
        result = body.meetings.map((_: unknown, i: number) => ({
          id: `batch-${i}`,
        }));
      } else if (path.endsWith("/team_attendance_edit_meeting")) {
        calls.push(body);
        result = editMeetingFixture(data, body.p, (options.active ?? true) && ["lead", "mentor", "admin"].includes(role), await page.evaluate(() => Date.now()));
      } else if (path.endsWith("/team_attendance_manage")) {
        calls.push(body);
        result = {};
        if (body.action === "open") {
          const opened = { code: "123456", expires_at: "2026-09-10T18:00:00Z" };
          result = opened;
          data.meetings[0].status="open";data.meetings[0].check_in_open=true;data.meetings[0].code_expires_at=opened.expires_at;
        }
        if (body.action === "close") {
          data.meetings[0].status = "closed";
          data.meetings[0].check_in_open = false;
          data.meetings[0].version++;
        }
        if (body.action === "finalize") {
          const meeting = data.meetings.find(m => m.id === body.p.meeting_id)!;
          const eligible = data.attendance.filter(a => a.meeting_id === meeting.id
            && data.snapshots.some(s => s.meeting_id === a.meeting_id && s.student_id === a.student_id && s.required)
            && ["pending", "absent"].includes(a.physical_status) && ["none", "denied"].includes(a.review_status)
            && !data.strikes.some(s => s.attendance_id === a.id && (s.category.trim().toLowerCase() === "unexcused absence" || s.source === "automatic_absence")));
          if (body.p.automatic_absence_strike_count !== eligible.length
            || JSON.stringify(body.p.automatic_absence_strike_attendance_ids) !== JSON.stringify(eligible.map(a => a.id).sort())) result = { error: "Automatic absence strike preview changed or is missing. Refresh and review before completing attendance" };
          else {
            meeting.status = "finalized"; meeting.check_in_open = false; meeting.version++;
            meeting.auto_absence_strikes_enabled = true;
            for (const a of data.attendance.filter(a => a.meeting_id === meeting.id && a.physical_status === "pending" && data.snapshots.some(s => s.meeting_id === a.meeting_id && s.student_id === a.student_id && s.required))) a.physical_status = "absent";
            for (const a of eligible) data.strikes.push({ id: `automatic-${a.id}`, attendance_id: a.id, meeting_id: a.meeting_id, student_id: a.student_id, category: "Unexcused Absence", quantity: 1, source: "automatic_absence", explanation: "Unexcused absence at completion", assigned_by: user.id, assigned_at: "2026-09-10T19:01:00Z", rescinded_at: null, rescind_reason: null });
            result = { automatic_absence_strikes: eligible.length };
          }
        }
        if (body.action === "attendance") {
          const attendance = data.attendance.find(a => a.id === body.p.attendance_id && a.meeting_id === body.p.meeting_id)!;
          Object.assign(attendance, body.p, {
            version: attendance.version + 1,
            review_reason: body.p.explanation,
            ...(body.p.review_status ? {reviewed_by: user.id, reviewed_at: "2026-09-09T15:10:00Z"} : {}),
          });
        }
        if (body.action === "strike") {
          data.strikes.push({
            id: "s1",
            attendance_id: "a1",
            meeting_id: "m1",
            student_id: student,
            category: body.p.category,
            quantity: body.p.quantity,
            explanation: body.p.explanation,
            assigned_by: lead,
            assigned_at: "2026-09-10T18:00:00Z",
            rescinded_at: null,
            rescind_reason: null,
          });
        }
      } else if (path.endsWith("/logout")) result = {};
      else throw new Error(`Unexpected request: ${path}`);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(result),
      });
    };
  await page.route("https://attendance-test.supabase.invalid/**", handleRequest);
  await page.goto("/");
  return { data, calls, handleRequest };
}
test("Attendance fixture accepts header and personal assignment reads but rejects unknown requests", async ({ page }) => {
  const { handleRequest } = await mock(page);
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Notifications", exact: true }).click();
  await expect(page.getByRole("region", { name: "Recent notifications" }).getByText("You’re all caught up.")).toBeVisible();
  const unknown = {
    request: () => ({ url: () => "https://attendance-test.supabase.invalid/rest/v1/rpc/unapproved_rpc", postDataJSON: () => ({}) }),
  } as unknown as Route;
  await expect(handleRequest(unknown)).rejects.toThrow("Unexpected request: /rest/v1/rpc/unapproved_rpc");
});
for (const width of [390, 1440]) {
  test(`student self check-in, notice, and layout ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await mock(page);
    if (width < 761) await page.getByRole('button', { name: 'Hub menu' }).click();
    await page.locator('.hub-nav a[href="#attendance"]').click();
    await expect(
      page.getByRole("button", { name: "Manage attendance" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: /Preseason build/ }).click();
    await page.getByLabel("6-digit meeting code").fill("000000");
    await page.getByRole("button", { name: "Check in", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
      "Invalid meeting code",
    );
    await page.getByLabel("6-digit meeting code").fill("123456");
    await page.getByRole("button", { name: "Check in", exact: true }).click();
    await expect(
      page.getByRole("dialog").getByText("Check-in recorded", { exact: true }),
    ).toBeVisible();
    expect(calls[1]).toEqual({ meeting_id: "m1", code: "123456" });
    await page
      .locator("summary")
      .filter({ hasText: /^Report attendance issue$/ })
      .click();
    await page.getByLabel("Expected departure").fill("2026-09-10T12:30");
    await page.getByRole("textbox", { name: "Reason", exact: true }).fill("Family commitment");
    await page
      .getByRole("button", { name: "Report an attendance issue", exact: true })
      .click();
    await expect(
      page.getByText("Excuse review pending", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    ).toBe(true);
    await page.getByRole("dialog").screenshot({
      path: `test-results/attendance-dialog-${width}-${test.info().title.includes("student") ? "student" : "lead"}.png`,
    });
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".attendance-section").screenshot({
      path: `test-results/attendance-student-${width}.png`,
    });
  });
  test(`mentor controls, separate reviews/strikes, and layout ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await mock(page, "mentor");
    if (width < 761) await page.getByRole('button', { name: 'Hub menu' }).click();
    await page.locator('.hub-nav a[href="#attendance"]').click();
    await page.locator('.att-tabs a[href="#attendance/calendar"]').click();
    await page
      .getByRole("button", { name: "New meeting", exact: true })
      .click();
    await page.getByLabel("Title", { exact: true }).fill("Build night");
    await page.getByLabel("Start (your local time)").fill("2026-09-11T16:00");
    await page.getByLabel("End (your local time)").fill("2026-09-11T18:00");
    await page
      .getByRole("button", { name: "Create meeting", exact: true })
      .click();
    await expect
      .poll(() => calls.some((c) => c.action === "create"))
      .toBe(true);
    await page.getByRole("button", { name: /Preseason build/ }).click();
    await page.getByText("Meeting controls", {exact:true}).click();
    await page.getByRole("button", { name: "Rotate check-in code" }).click();
    await expect(page.getByText("123456", { exact: true })).toBeVisible();
    await page
      .locator(".att-record > summary")
      .filter({ hasText: "Alex Student" })
      .click();
    await page
      .getByText("Review / correct attendance", { exact: true })
      .click();
    await page.getByRole("combobox", {name:/^Attendance/}).selectOption("late");
    await page
      .getByLabel("Excuse status")
      .selectOption("excused");
    await page
      .getByLabel("Review / correction explanation")
      .fill("Approved transportation issue");
    await page.getByRole("button", { name: "Save attendance review" }).click();
    await expect(
      page.locator(".att-badge").filter({ hasText: /^Excused$/ }),
    ).toBeVisible();
    await page.getByText("Assign attendance notice", { exact: true }).first().click();
    await page.getByLabel("Category").selectOption("Insufficient Notice");
    await page.getByLabel("Quantity").fill("2");
    await page
      .getByLabel("Explanation", { exact: true })
      .fill("Notice reviewed separately");
    await page
      .getByRole("button", { name: "Assign attendance notice", exact: true })
      .click();
    await expect(
      page.getByText("+2 · Insufficient Notice", { exact: true }),
    ).toBeVisible();
    expect(calls.find((c) => c.action === "strike").p.quantity).toBe(2);
    expect(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    ).toBe(true);
    await page.getByRole("dialog").screenshot({
      path: `test-results/attendance-dialog-${width}-${test.info().title.includes("student") ? "student" : "lead"}.png`,
    });
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator(".attendance-section").screenshot({
      path: `test-results/attendance-lead-${width}.png`,
    });
  });
}
test("percentages exclude excuses/not-required, count late/early, and derive active strike thresholds", () => {
  const d = fixture();
  d.meetings = [];
  d.attendance = [];
  d.snapshots = [];
  const base = fixture();
  for (const [i, [physical, review, required]] of (
    [
      ["present", "none", true],
      ["late", "none", true],
      ["left_early", "none", true],
      ["absent", "none", true],
      ["absent", "excused", true],
      ["absent", "not_required", true],
      ["present", "none", false],
    ] as const
  ).entries()) {
    const id = String(i);
    d.meetings.push({ ...base.meetings[0], id, status: "finalized" });
    d.attendance.push({
      ...base.attendance[0],
      id,
      meeting_id: id,
      physical_status: physical,
      review_status: review,
    });
    d.snapshots.push({ ...base.snapshots[0], meeting_id: id, required });
  }
  expect(summary(d, student)).toMatchObject({
    percent: 75,
    attended: 3,
    total: 4,
    late: 1,
    early: 1,
    strikes: 0,
  });
  d.strikes = [
    { id: "s1", student_id: student, quantity: 3, rescinded_at: null },
    { id: "s2", student_id: student, quantity: 2, rescinded_at: null },
    { id: "s3", student_id: student, quantity: 10, rescinded_at: "2026-01-01" },
  ] as Data["strikes"];
  expect(summary(d, student).strikes).toBe(5);
  expect(strikeAction(3)).toContain("member / family communication");
  expect(strikeAction(5)).toContain("Leadership participation review required");
  expect(summary(fixture(), student).percent).toBeNull();
  d.policy={user_id:student,can_review:false,can_review_requests:false,can_read_team:false,can_manage_meetings:false,strike_year_start:'2026-01-01T00:00:00Z',people:[],warnings:[]};
  d.strikes[0].assigned_at='2025-12-31T23:59:59Z';d.strikes[1].assigned_at='2026-01-01T00:00:00Z';
  expect(summary(d,student).strikes).toBe(2);expect(d.strikes).toHaveLength(3);
});

for (const width of [390, 1440]) {
  test(`calendar presets, validation, routes and focused tabs ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls, data } = await mock(page, "lead");
    await expect(page.locator(".attendance-stats")).toHaveCount(0);
    if (width < 761) await page.getByRole('button', { name: 'Hub menu' }).click();
    await page.locator('.hub-nav a[href="#attendance"]').click();
    await page.locator('.att-tabs a[href="#attendance/calendar"]').click();
    await expect(
      page
        .getByRole("navigation", { name: "Attendance views" })
        .getByRole("link", { name: "Calendar" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".attendance-stats")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Quick access" }),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await page
      .getByRole("button", {
        name: "Create meeting on Fri, Sep 11, 2026",
        exact: true,
      })
      .click();
    const modal = page.getByRole("dialog");
    await expect(modal.getByLabel("Start (your local time)")).toHaveValue(
      "2026-09-11T18:00",
    );
    await expect(modal.getByLabel("End (your local time)")).toHaveValue(
      "2026-09-11T21:00",
    );
    await modal
      .getByRole("button", { name: "Competition", exact: true })
      .click();
    await expect(modal.getByLabel("Title", { exact: true })).toHaveValue(
      "Competition",
    );
    await modal.getByLabel("Required attendance").selectOption("selected");
    await modal
      .getByRole("button", { name: "Create meeting", exact: true })
      .click();
    await expect(modal.getByRole("alert")).toContainText(
      "Select at least one required student",
    );
    expect(calls.filter((c) => c.action === "create")).toHaveLength(0);
    await modal.getByLabel("Alex Student · Registered").check();
    await modal.getByLabel("End (your local time)").fill("2026-09-11T17:00");
    await modal
      .getByRole("button", { name: "Create meeting", exact: true })
      .click();
    await expect(modal.getByRole("alert")).toContainText(
      "End time must be after start time",
    );
    await modal.getByLabel("End (your local time)").fill("2026-09-11T21:00");
    await modal.screenshot({
      path: `test-results/attendance-create-${width}.png`,
    });
    await modal
      .getByRole("button", { name: "Create meeting", exact: true })
      .click();
    await expect(modal).toHaveCount(0);
    expect(calls.find((c) => c.action === "create").p).toMatchObject({
      title: "Competition",
      meeting_type: "other",
      late_minutes: 5,
      requirement: "selected",
      selected_students: [student],
    });
    await page.getByRole("link", { name: "Roster", exact: true }).click();
    await page.getByLabel("Find a member").fill("Missing");
    await expect(page.getByText("No members match your search.")).toBeVisible();
    await page.getByLabel("Find a member").fill("Alex");
    await page.locator(".att-record > summary").click();
    await page.getByLabel("Member status").selectOption("prospective");
    await page.getByRole("button", { name: "Save member" }).click();
    await expect
      .poll(() => calls.some((c) => c.action === "member"))
      .toBe(true);
    data.attendance[0].notice_at = "2026-09-09T12:00:00Z";
    data.attendance[0].notice_reason = "Appointment";
    data.attendance[0].review_status = "pending";
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await page.locator('.att-tabs a[href="#attendance/notices"]').click();
    await expect(page.getByText("Appointment", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Attendance corrections & notices", { exact: true }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Attendance Notices", exact: true }).click();
    await expect(page.getByText("No attendance notices match this view.")).toBeVisible();
    await page.getByRole("link", { name: "History", exact: true }).click();
    await page.getByLabel("History meeting").selectOption("m1");
    await page.getByRole("button", { name: "Load history" }).click();
    await expect(
      page.getByText("History loaded", { exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    ).toBe(true);
    // Keep the cross-origin Home navigation on the frontend under test.
    await page.route("https://team.frc4418.org/", route => route.fulfill({status:302,headers:{location:"http://127.0.0.1:4422/"}}));
    await page.getByRole("link", { name: "Team Hub / Home" }).click();
    await expect(
      page.getByRole("heading", { name: "My 4418", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".attendance-stats")).toHaveCount(0);
  });
}

test("week time slots prefill optional meetings; expired code and finalized actions are hidden", async ({
  page,
}) => {
  const { calls } = await mock(page, "mentor");
  await page.goto("/#attendance/calendar");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Create meeting on Thu, Sep 10, 2026 at 15:00",
      exact: true,
    })
    .click();
  await expect(page.getByLabel("Start (your local time)")).toHaveValue(
    "2026-09-10T15:00",
  );
  await page.getByRole("button", { name: "Optional", exact: true }).click();
  await expect(page.getByLabel("Required attendance")).toHaveValue("optional");
  await page
    .getByRole("button", { name: "Create meeting", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls.find((c) => c.action === "create").p).toMatchObject({
    requirement: "optional",
    meeting_type: "other",
  });
  await page.getByRole("button", { name: /Preseason build/ }).click();
  await page.getByText("Meeting controls", {exact:true}).click();
    await page.getByRole("button", { name: "Rotate check-in code" }).click();
  await expect(page.getByText("123456", { exact: true })).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-09-10T19:01:00Z"));
  await expect(page.getByText("123456", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Close check-in", exact: true })
    .click();
  await expect(
    page.getByRole("dialog").getByText("Meeting ended",{exact:true}),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Complete attendance" }).click();
  await expect(
    page.getByRole("dialog").locator(".att-badge.finalized"),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Open check-in", exact: true }),
  ).toHaveCount(0);
});

test("student deep links never show team roster or leadership controls", async ({
  page,
}) => {
  await mock(page);
  await expect(page.locator(".attendance-section")).toHaveCount(0);
  await page.goto("/#attendance/roster");
  await expect(
    page.getByRole("heading", { name: "Meeting calendar" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Roster", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "New meeting", exact: true }),
  ).toHaveCount(0);
  await page.locator('.att-tabs a[href="#attendance/notices"]').click();
  await expect(
    page.getByText("You’re all caught up. No requests match this view."),
  ).toBeVisible();
  await expect(page.getByText("Attendance corrections & notices", { exact: true })).toHaveCount(0);
});

for (const width of [390, 1440])
  test(`recurrence and active roster early departure ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await mock(page, "lead");
    if (width < 761) await page.getByRole('button', { name: 'Hub menu' }).click();
    await page.locator('.hub-nav a[href="#attendance"]').click();
    await page.locator('.att-tabs a[href="#attendance/calendar"]').click();
    await page
      .getByRole("button", { name: "New meeting", exact: true })
      .click();
    await page.getByLabel("Start (your local time)").fill("2026-09-08T18:00");
    await page.getByLabel("End (your local time)").fill("2026-09-08T21:00");
    await page.getByLabel("Repeat", { exact: true }).selectOption("custom");
    await page.getByLabel("Repeat through (end date)").fill("2026-09-17");
    await page.getByLabel("Tuesday", { exact: true }).check();
    await page.getByLabel("Thursday", { exact: true }).check();
    await page.getByRole("button", { name: "Preview meetings" }).click();
    await expect(page.getByRole("dialog").getByRole("status")).toContainText(
      "4 meetings",
    );
    await page
      .getByRole("dialog")
      .screenshot({ path: `test-results/recurrence-${width}.png` });
    await page
      .getByRole("button", { name: "Create meeting", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(calls.find((c) => c.meetings).meetings).toHaveLength(4);
    await page.getByRole("button", { name: /Preseason build/ }).click();
    await page.locator(".att-record > summary").click();
    await page
      .locator("summary")
      .filter({ hasText: /^Mark left early$/ })
      .click();
    await expect(page.getByLabel("Departure excuse decision")).toHaveCount(0);
    await page.getByRole("button", { name: "Confirm left early" }).click();
    await expect
      .poll(() =>
        calls.some(
          (c) =>
            c.action === "attendance" && c.p.physical_status === "left_early",
        ),
      )
      .toBe(true);
    expect(calls.find((c) => c.action === "attendance").p.review_status).toBeUndefined();
    expect(calls.some((c) => c.action === "strike")).toBe(false);
    await page.getByRole("group",{name:"Live roster filter"}).getByRole("button",{name:"All",exact:true}).click();
    await expect(page.locator(".att-record > summary")).toHaveCount(1);
    await page
      .getByRole("dialog")
      .screenshot({ path: `test-results/live-roster-${width}.png` });
    expect(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    ).toBe(true);
  });

for (const width of [390, 1440])
  test(`future late-arrival requests stay pending and show planned time ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await mock(page);
    await page.clock.setFixedTime(new Date("2026-09-09T15:00:00Z"));
    if (width < 761) await page.getByRole('button', { name: 'Hub menu' }).click();
    await page.locator('.hub-nav a[href="#attendance"]').click();
    await page.getByRole("button", { name: /Preseason build/ }).click();
    await page
      .locator("summary")
      .filter({ hasText: /^Report attendance issue$/ })
      .click();
    await page
      .getByLabel("How will your attendance be affected?")
      .selectOption("late");
    const expected = "2026-09-10T11:45";
    await expect(page.getByLabel("Expected arrival")).toHaveValue("2026-09-10T11:15");
    await page.getByLabel("Expected arrival").fill(expected);
    await page.getByRole("textbox", { name: "Reason", exact: true }).fill("Transportation");
    await page
      .getByRole("button", { name: "Report an attendance issue", exact: true })
      .click();
    await expect.poll(()=>calls[0]?.p.notice_type).toBe("late");
    expect(calls[0].p.expected_at).toBe("2026-09-10T17:45:00.000Z");
    await expect(
      page
        .getByRole("dialog")
        .getByText("Excuse review pending", { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("dialog").getByLabel("Reason",{exact:true})).not.toBeVisible();
    await expect(page.getByRole("dialog").getByText("Late arrival requested · Pending")).toBeVisible();
    await expect(
      page.getByRole("dialog").getByText(/26.0 hours before the meeting/),
    ).toBeVisible();
    await expect(
      page.getByRole("dialog").getByText("Late arrival requested · Pending", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("dialog")
      .screenshot({ path: `test-results/late-request-${width}.png` });
  });
test("leadership request filters separate pending, excused and denied", async ({
  page,
}) => {
  const { data } = await mock(page, "mentor");
  data.attendance[0].notice_at = "2026-09-09T15:00:00Z";
  data.attendance[0].notice_reason = "Transportation";
  data.attendance[0].review_status = "excused";
  await page.locator('.hub-nav a[href="#attendance"]').click();
  await page.locator('.att-tabs a[href="#attendance/notices"]').click();
  await expect(
    page.getByText("You’re all caught up. No requests match this view."),
  ).toBeVisible();
  await page.getByLabel("Request status").selectOption("excused");
  await expect(
    page.getByRole("button", { name: "Open meeting" }),
  ).toBeVisible();
  await page.getByLabel("Request status").selectOption("denied");
  await expect(page.getByRole("button", { name: "Open meeting" })).toHaveCount(
    0,
  );
  await page.evaluate(async()=>{const {supabase}=await import(/* @vite-ignore */ '/src/attendance/'+'service.ts');const {data:{session}}=await supabase.auth.getSession();await supabase.auth._notifyAllSubscribers('SIGNED_IN',session,false);});
  await expect(page.getByLabel("Request status")).toHaveValue("denied");expect(page.url()).toContain('#attendance/notices');
  data.attendance[0].review_status = "denied";
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open meeting" }),
  ).toBeVisible();
});

for(const width of [390,1440])test(`upcoming and in-progress roster sync and active default ${width}`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await mock(page,'lead');await page.setViewportSize({width,height:900});let synced=0;
 await page.route('**/rpc/team_attendance_sync_future_rosters',async r=>{synced++;await r.fulfill({json:{added:2,promoted:1,skipped:1}});});
 await page.goto('/#attendance/calendar');await expect(page.getByRole('button',{name:'Sync meeting rosters',exact:true})).not.toBeVisible();await page.getByText('Roster tools',{exact:true}).click();await page.getByRole('button',{name:'Sync meeting rosters',exact:true}).click();
 await expect(page.getByText('Added 2; newly required 1; preserved for review 1.',{exact:true})).toBeVisible();expect(synced).toBe(1);
 await page.getByRole('button',{name:'New meeting',exact:true}).click();const d=page.getByRole('dialog');
 await expect(d.getByLabel('Required attendance')).toHaveValue('active');await expect(d.getByRole('option',{name:'Registered students only',exact:true})).toHaveCount(1);
 await d.getByLabel('Required attendance').selectOption('registered');await expect(d.getByLabel('Required attendance')).toHaveValue('registered');
 await d.getByRole('button',{name:'Preseason',exact:true}).click();await expect(d.getByLabel('Required attendance')).toHaveValue('active');
 await page.screenshot({path:`test-results/roster-sync-${width}.png`,fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
test('students have no meeting roster sync action',async({page})=>{await mock(page);await page.goto('/#attendance/calendar');await expect(page.getByRole('button',{name:'Sync meeting rosters'})).toHaveCount(0);});

for(const width of [390,1440])test(`student refresh reveals newly rostered in-progress meeting without bypassing check-in ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const {data,calls}=await mock(page,'student',{configure:data=>{
  data.meetings=[];data.attendance=[];data.snapshots=[];
 }});
 await page.goto('/#attendance/calendar');
 await expect(page.getByText('Your meetings will appear here when leadership adds you to a roster.',{exact:false})).toBeVisible();
 await expect(page.getByRole('button',{name:/Preseason build/})).toHaveCount(0);
 // Simulate the RLS-visible records returned after leadership syncs this member.
 const synced=fixture();
 data.meetings=synced.meetings;data.attendance=synced.attendance;data.snapshots=synced.snapshots;
 data.meetings[0].code_expires_at='2026-09-10T17:09:00Z';
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(page.getByRole('button',{name:/Preseason build.*In progress/})).toBeVisible();
 await page.getByRole('button',{name:'View meeting / check in',exact:true}).click();
 const dialog=page.getByRole('dialog');
 await expect(dialog.getByText("You're expected at this meeting",{exact:true})).toBeVisible();
 await expect(dialog.getByText('Not checked in',{exact:true})).toBeVisible();
 await expect(dialog.getByText('Check-in is not open. Ask leadership for a current code.',{exact:true})).toBeVisible();
 await expect(dialog.getByRole('button',{name:'Check in',exact:true})).toHaveCount(0);
 expect(calls).toEqual([]);expect(data.attendance[0].checked_in_at).toBeNull();
 await dialog.getByRole('button',{name:'Close',exact:true}).click();
 data.meetings[0].code_expires_at='2026-09-10T18:00:00Z';
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await page.getByRole('button',{name:/Preseason build/}).click();
 await dialog.getByLabel('6-digit meeting code').fill('000000');
 await dialog.getByRole('button',{name:'Check in',exact:true}).click();
 await expect(dialog.getByRole('alert')).toContainText('Invalid meeting code');
 expect(data.attendance[0].checked_in_at).toBeNull();
 await dialog.getByLabel('6-digit meeting code').fill('123456');
 await dialog.getByRole('button',{name:'Check in',exact:true}).click();
 await expect(dialog.getByText('Check-in recorded',{exact:true})).toBeVisible();
 expect(calls).toEqual([{meeting_id:'m1',code:'000000'},{meeting_id:'m1',code:'123456'}]);
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

for(const width of [390,1440])test(`compact request inbox decisions preserve physical attendance ${width}`,async({page})=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width,height:900});const {data,calls}=await mock(page,'mentor');
 Object.assign(data.attendance[0],{notice_at:'2026-09-09T15:00:00Z',notice_type:'early',notice_reason:'Appointment',review_status:'pending',physical_status:'left_early',left_at:'2026-09-10T17:05:00Z'});
 await page.goto('/#attendance/notices');await expect(page.getByRole('button',{name:'Excuse',exact:true})).toBeVisible();await expect(page.getByRole('combobox',{name:/^Attendance/})).not.toBeVisible();await expect(page.getByRole('button',{name:'Add / review attendance notices',exact:true})).not.toBeVisible();
 await page.getByLabel('Review reason',{exact:true}).fill('Appointment confirmed');await page.screenshot({path:`test-results/request-inbox-${width}.png`,fullPage:true});await page.getByRole('button',{name:'Excuse',exact:true}).click();
 await expect.poll(()=>calls.at(-1)).toEqual({action:'attendance',p:{meeting_id:'m1',attendance_id:'a1',version:1,review_status:'excused',left_at:'2026-09-10T17:05:00Z',explanation:'Appointment confirmed'}});expect(data.attendance[0].physical_status).toBe('left_early');expect(data.strikes).toHaveLength(0);
 data.attendance[0].review_status='pending';await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByLabel('Review reason',{exact:true}).fill('Not approved');await page.getByRole('button',{name:'Deny',exact:true}).click();await expect.poll(()=>calls.at(-1)?.p.review_status).toBe('denied');expect(calls.at(-1).p).not.toHaveProperty('physical_status');
 await page.getByLabel('Request status').selectOption('denied');await page.getByText('Attendance corrections & notices',{exact:true}).click();await expect(page.getByRole('button',{name:'Review excuse / correct attendance',exact:true})).toBeVisible();expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});

for(const width of [390,1440]) test(`same-account auth preserves modal and checkout state ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data,calls}=await mock(page,'student');
 data.attendance[0].checked_in_at='2026-09-10T17:00:00Z';data.attendance[0].physical_status='present';
 let reads=0;page.on('request',r=>{if(r.url().includes('/team_meetings'))reads++;});
 await page.goto('/#attendance/calendar');await page.getByRole('button',{name:/Preseason build/}).click();
 await page.getByText('Report attendance issue',{exact:true}).click();await page.getByLabel('Reason',{exact:true}).fill('Keep this unsent request');
 const baseline=reads;
 await page.evaluate(async()=>{
  const {supabase}=await import(/* @vite-ignore */ '/src/attendance/' + 'service.ts');const {data:{session}}=await supabase.auth.getSession();
  await supabase.auth._notifyAllSubscribers('SIGNED_IN',session,false);
  await supabase.auth._notifyAllSubscribers('TOKEN_REFRESHED',session,false);
  window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));
 });
 await expect(page.getByRole('dialog')).toBeVisible();await expect(page.getByLabel('Reason',{exact:true})).toHaveValue('Keep this unsent request');expect(reads).toBe(baseline);expect(page.url()).toContain('#attendance/calendar');
 await expect(page.getByRole('dialog').getByText('In progress',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Check out',exact:true}).click();await page.getByRole('button',{name:'Confirm check-out',exact:true}).click();
 await expect(page.getByText('Checked out',{exact:true})).toBeVisible();await expect(page.getByText('Left early',{exact:true})).toBeVisible();await expect(page.getByText('Duration: 10 min',{exact:false})).toBeVisible();await expect(page.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);expect(calls.at(-1)).toEqual({meeting_id:'m1'});expect(data.attendance[0].review_status).toBe('none');expect(data.strikes).toHaveLength(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.getByRole('dialog').screenshot({path:`test-results/checkout-${width}.png`});
 await page.evaluate(async()=>{const {supabase}=await import(/* @vite-ignore */ '/src/attendance/' + 'service.ts');await supabase.auth._notifyAllSubscribers('SIGNED_OUT',null,false);});
 await expect(page.getByRole('dialog')).toHaveCount(0);await expect(page.getByRole('heading',{name:'Team sign in',exact:true})).toBeVisible();
});
test('meeting vocabulary and duration use actual timestamps only',()=>{
 const m=fixture().meetings[0],a=fixture().attendance[0];const now=Date.parse('2026-09-10T17:10:00Z');
 expect(meetingState({...m,status:'draft'},Date.parse(m.starts_at)-1)).toBe('Upcoming');expect(meetingState(m,now)).toBe('In progress');expect(meetingState(m,Date.parse(m.ends_at))).toBe('Meeting ended');expect(meetingState({...m,status:'finalized'},now)).toBe('Attendance complete');
 expect(attendanceDuration({...a,checked_in_at:m.starts_at,physical_status:'present'},m,now)).toBe('10 min');expect(attendanceDuration({...a,checked_in_at:m.starts_at,physical_status:'present'},m,Date.parse(m.ends_at))).toBeNull();expect(attendanceDuration(a)).toBeNull();expect(attendanceDuration({...a,checked_in_at:m.starts_at})).toBeNull();expect(attendanceDuration({...a,checked_in_at:m.starts_at,left_at:m.ends_at})).toBe('2h 0m');
});

for(const width of [390,1440])test(`V3 arrival, live time and missing departure ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data}=await mock(page);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('/#attendance/calendar');await page.getByRole('button',{name:'View meeting / check in',exact:true}).click();const dialog=page.getByRole('dialog');
 await expect(dialog.getByText("You're expected at this meeting",{exact:true})).toBeVisible();await expect(dialog.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);
 await dialog.getByLabel('6-digit meeting code').fill('123456');await dialog.getByRole('button',{name:'Check in',exact:true}).click();
 await expect(dialog.getByText("You're checked in",{exact:true})).toBeVisible();await expect(dialog.getByText('Here for 7 min',{exact:true})).toBeVisible();await expect(dialog.getByRole('button',{name:'Check out',exact:true})).toBeVisible();
 await page.clock.setFixedTime(new Date('2026-09-10T18:03:00Z'));await expect(dialog.getByText('Here for 1h 0m',{exact:true})).toBeVisible();
 await dialog.screenshot({path:`test-results/v3-checked-in-${width}.png`});
 await page.clock.setFixedTime(new Date('2026-09-10T19:01:00Z'));await expect(dialog.getByText('Meeting ended',{exact:true})).toBeVisible();await expect(dialog.getByRole('button',{name:'Check out',exact:true})).toBeVisible();await expect(dialog.getByText('Departure not recorded · duration unavailable')).toBeVisible();expect(data.attendance[0].left_at).toBeNull();await expect(dialog.getByText(/Here for/)).toHaveCount(0);
 await expect(dialog.getByRole('button',{name:'Complete attendance',exact:true})).toHaveCount(0);expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);expect(errors).toEqual([]);
});
for(const width of [390,1440])test(`V3 compact roster attention and completion ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data,calls}=await mock(page,'mentor');
 data.members.push({student_id:'other',display_name:'Jordan Here',member_status:'registered',team_area:'Build'});
 data.snapshots.push({...data.snapshots[0],student_id:'other'});data.attendance.push({...data.attendance[0],id:'a2',student_id:'other',physical_status:'present',checked_in_at:'2026-09-10T17:00:00Z'});
 await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');
 await expect(dialog.getByText('2 expected · 1 here · 0 checked out · 1 not checked in · 0 excused')).toBeVisible();await expect(dialog.getByRole('region',{name:'Needs attention'})).toBeVisible();
 const filters=dialog.getByRole('group',{name:'Live roster filter'});
 await filters.getByRole('button',{name:'Here',exact:true}).click();await expect(dialog.locator('.att-record')).toHaveCount(1);await expect(dialog.locator('.att-record')).toContainText('Jordan Here');
 await filters.getByRole('button',{name:'Not checked in',exact:true}).click();await expect(dialog.locator('.att-record')).toHaveCount(1);await expect(dialog.locator('.att-record')).toContainText('Alex Student');
 await filters.getByRole('button',{name:'Requests',exact:true}).click();await expect(dialog.getByText('No students match this view.')).toBeVisible();
 await filters.getByRole('button',{name:'All',exact:true}).click();await dialog.locator('.att-record > summary').first().click();await expect(dialog.getByRole('button',{name:'Review excuse / correct attendance'})).toBeVisible();await dialog.locator('.att-record > summary').first().click();
 await dialog.screenshot({path:`test-results/v3-roster-${width}.png`});
 await page.clock.setFixedTime(new Date('2026-09-10T19:01:00Z'));await expect(dialog.getByText('Meeting ended',{exact:true})).toBeVisible();await expect(dialog.getByRole('button',{name:'Open check-in',exact:true})).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Complete attendance',exact:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'Close check-in',exact:true}).click();await expect(dialog.getByRole('button',{name:'Complete attendance',exact:true})).toBeVisible();page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();await expect.poll(()=>calls.at(-1)?.action).toBe('finalize');await expect(dialog.locator('.att-badge.finalized')).toHaveText('Attendance complete');expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
});

test('V3 future check-in availability and editable collapsed absence summary',async({page})=>{
 const {data,calls}=await mock(page);await page.clock.setFixedTime(new Date('2026-09-09T15:00:00Z'));data.meetings[0].check_in_open=false;await page.goto('/#attendance/calendar');await page.getByRole('button',{name:'View meeting / check in',exact:true}).click();const dialog=page.getByRole('dialog');
 await expect(dialog.getByText('Upcoming',{exact:true})).toBeVisible();await expect(dialog.getByText(/Leadership can open check-in from/)).toBeVisible();await expect(dialog.getByRole('button',{name:'Check in',exact:true})).toHaveCount(0);
 await dialog.getByText('Report attendance issue',{exact:true}).click();await expect(dialog.getByLabel('Expected arrival')).toHaveCount(0);await expect(dialog.getByLabel('Expected departure')).toHaveCount(0);await dialog.getByLabel('Reason',{exact:true}).fill('School activity');await dialog.getByRole('button',{name:'Report an attendance issue',exact:true}).click();await expect(dialog.getByText('Absence requested · Pending')).toBeVisible();await expect(dialog.getByLabel('Reason',{exact:true})).not.toBeVisible();await dialog.getByText('Edit request',{exact:true}).click();await expect(dialog.getByRole('textbox',{name:'Reason',exact:true})).toHaveValue('School activity');await dialog.getByRole('textbox',{name:'Reason',exact:true}).fill('Updated school activity');await dialog.getByRole('button',{name:'Report an attendance issue',exact:true}).click();await expect(dialog.locator('.att-request-reason').getByText('Updated school activity',{exact:true})).toBeVisible();await expect(dialog.getByRole('textbox',{name:'Reason',exact:true})).not.toBeVisible();expect(calls.at(-1).p.notice_type).toBe('absent');expect(calls.at(-1).p.reason).toBe('Updated school activity');
});

test('strike cards use available names and safe labels instead of raw actor IDs',async({page})=>{
 const {data}=await mock(page,'mentor');data.strikes=[{id:'strike',attendance_id:'a1',meeting_id:'m1',student_id:student,category:'attendance',quantity:1,explanation:'Missed required meeting',assigned_by:lead,assigned_at:'2026-09-10T17:00:00Z',rescinded_at:null,rescind_reason:null}];
 await page.goto('/#attendance/strikes');await expect(page.locator('.att-fieldset')).toContainText('Name unavailable');await expect(page.locator('.att-fieldset')).not.toContainText(lead);
 data.members.push({student_id:lead,display_name:'Coach Morgan',member_status:'registered',team_area:''});await page.reload();await expect(page.locator('.att-fieldset')).toContainText('Coach Morgan');
});

for(const role of ['student','lead'])test(`checkout visible on calendar with closed check-in for ${role}`,async({page})=>{
 await page.setViewportSize({width:390,height:844});const {data,calls}=await mock(page,role);
 const uid=role==='lead'?lead:student;data.attendance[0].student_id=uid;data.attendance[0].checked_in_at='2026-09-10T17:00:00Z';data.attendance[0].physical_status='late';data.snapshots[0].student_id=uid;data.meetings[0].status='closed';data.meetings[0].check_in_open=false;data.meetings[0].code_expires_at='2026-09-10T17:01:00Z';
 await page.goto('/#attendance/calendar');const current=page.getByRole('region',{name:'Your current attendance'});await expect(current.getByRole('button',{name:'Check out',exact:true})).toBeVisible();await expect(current).toContainText('Arrived');await expect(current).toContainText('Here for 10 min');
 if(role==='lead'){await page.getByRole('button',{name:/Preseason build/}).click();await expect(page.getByRole('dialog').getByRole('button',{name:'Check out',exact:true})).toBeVisible();await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();}
 await current.screenshot({path:`test-results/checkout-calendar-${role}.png`});
 await current.getByRole('button',{name:'Check out',exact:true}).click();await current.getByRole('button',{name:'Confirm check-out',exact:true}).click();await expect(current).toContainText('Checked out');await expect(current).toContainText('Duration: 10 min');await expect(current).toContainText('Left early');await expect(current.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);expect(calls.at(-1)).toEqual({meeting_id:'m1'});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('expected lead explicitly checks self in without changing another attendee',async({page})=>{
 const {data,calls}=await mock(page,'lead');data.attendance[0].student_id=lead;data.snapshots[0].student_id=lead;data.members.push({student_id:lead,display_name:'Alex Lead',member_status:'registered',team_area:'Build'});
 data.attendance.push({...data.attendance[0],id:'other-attendance',student_id:student});data.meetings[0].check_in_open=false;data.meetings[0].status='draft';
 await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'Open check-in',exact:true}).click();
 expect(data.attendance[0].checked_in_at).toBeNull();expect(calls).toHaveLength(1);
 await dialog.getByRole('button',{name:'Check myself in',exact:true}).click();await expect.poll(()=>calls.at(-1)).toEqual({meeting_id:'m1',code:'123456'});expect(data.attendance[1].checked_in_at).toBeNull();await expect(dialog.getByRole('button',{name:'Close check-in',exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'Check out',exact:true}).click();await dialog.getByRole('button',{name:'Confirm check-out',exact:true}).click();await expect(dialog.locator('.att-roster-counts')).toContainText('1 checked out');await dialog.getByRole('group',{name:'Live roster filter'}).getByRole('button',{name:'Checked out',exact:true}).click();await expect(dialog.locator('.att-record')).toHaveCount(1);await expect(dialog.locator('.att-record')).toContainText('Alex Lead');await expect(dialog.locator('.att-record')).toContainText('Duration: 7 min');await expect(dialog.locator('.att-record')).toContainText('Left early');
});

for(const width of [390,1440])test(`admin-role Operations Lead explicitly checks self in and retains meeting controls ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const {data,calls}=await mock(page,'admin',{configure:(data,id)=>{data.policy={user_id:id,can_participate:true,can_review:false,can_review_requests:false,can_read_team:true,can_manage_meetings:true,strike_year_start:null,people:[],warnings:[]};}});data.attendance[0].student_id=lead;data.snapshots[0].student_id=lead;data.members.push({student_id:lead,display_name:'Synthetic Operations Lead',member_status:'registered',team_area:'Build'});
 data.attendance.push({...data.attendance[0],id:'other-attendance',student_id:student});data.meetings[0].check_in_open=false;data.meetings[0].status='draft';
 await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'Open check-in',exact:true}).click();
 expect(data.attendance[0].checked_in_at).toBeNull();expect(calls).toHaveLength(1);
 await dialog.getByRole('button',{name:'Check myself in',exact:true}).click();await expect.poll(()=>calls.at(-1)).toEqual({meeting_id:'m1',code:'123456'});expect(data.attendance[1].checked_in_at).toBeNull();await expect(dialog.getByRole('button',{name:'Close check-in',exact:true})).toBeVisible();
 await dialog.getByRole('button',{name:'Check out',exact:true}).click();await dialog.getByRole('button',{name:'Confirm check-out',exact:true}).click();await expect(dialog.locator('.att-roster-counts')).toContainText('1 checked out');await dialog.getByRole('group',{name:'Live roster filter'}).getByRole('button',{name:'Checked out',exact:true}).click();await expect(dialog.locator('.att-record')).toHaveCount(1);await expect(dialog.locator('.att-record')).toContainText('Synthetic Operations Lead');await expect(dialog.locator('.att-record')).toContainText('Duration: 7 min');await expect(dialog.locator('.att-record')).toContainText('Left early');
});

test('policy check-in controls and notice thresholds share exact boundaries',()=>{
 const m=fixture().meetings[0],start=Date.parse(m.starts_at);
 expect(checkInControls(m,start-7*86400000)).toMatchObject({canOpen:false,canClose:false,open:false});
 expect(checkInControls(m,start-1800000)).toMatchObject({canOpen:true,open:true,canClose:true});
 expect(checkInControls({...m,status:'finalized'},start)).toMatchObject({canOpen:false,canClose:false});
 const a=fixture().attendance[0];
 for(const notice_type of ['absent','late','early'] as const){
  expect(noticeTiming({...a,notice_type,notice_at:new Date(start-86400000).toISOString()},m)).toContain('At least 24');
  expect(noticeTiming({...a,notice_type,notice_at:new Date(start-86400000+1).toISOString()},m)).toContain('approved exception requires review');
 }
 expect(strikeAction(2)).toContain('Mentor discussion and parent / guardian contact required');
 expect(strikeAction(5)).toContain('Leadership participation review required');
});
for(const width of [390,1440])test(`policy lead personal requests and future controls ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data,calls}=await mock(page,'lead');
 await page.clock.setFixedTime(new Date('2026-09-09T15:00:00Z'));
 data.attendance[0].student_id=lead;data.snapshots[0].student_id=lead;data.meetings[0].status='draft';data.meetings[0].check_in_open=false;
 await page.goto('/#attendance/calendar');await page.getByRole('button',{name:/Preseason build/}).click();const d=page.getByRole('dialog');
 await d.getByText('Meeting controls',{exact:true}).click();await expect(d.getByRole('button',{name:'Close check-in',exact:true})).toHaveCount(0);await expect(d.getByRole('button',{name:'Open check-in',exact:true})).toHaveCount(0);
 for(const kind of ['absent','late','early']){
  await d.getByText(calls.length?'Edit request':'Report attendance issue',{exact:true}).click();
  await d.getByLabel('How will your attendance be affected?').selectOption(kind);
  if(kind!=='absent')await d.getByLabel(kind==='late'?'Expected arrival':'Expected departure',{exact:true}).fill('2026-09-10T12:00');
  await d.getByRole('textbox',{name:'Reason',exact:true}).fill('Confirmed school activity');await d.getByRole('button',{name:'Report an attendance issue',exact:true}).click();
  await expect.poll(()=>calls.at(-1)?.p.notice_type).toBe(kind);
  expect(calls.at(-1).p.student_id).toBeUndefined();
  await expect(d.getByRole('textbox',{name:'Reason',exact:true})).not.toBeVisible();
 }
 await expect(d.getByRole('button',{name:'Excuse',exact:true})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
for(const width of [390,1440])test(`policy dashboard search strike thresholds and privacy ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data}=await mock(page,'mentor');const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 data.policy={user_id:lead,can_review:true,can_review_requests:true,can_read_team:true,can_manage_meetings:true,strike_year_start:'2026-01-01T00:00:00Z',people:[{id:student,name:'Alex Student',role:'student',positions:['Software Lead']}],warnings:[]};
 data.members.push({student_id:'other',display_name:'Jordan Five',member_status:'registered',team_area:'Build'});
 data.strikes=[{id:'s1',attendance_id:'a1',meeting_id:'m1',student_id:student,category:'Other',quantity:2,explanation:'Reviewed',assigned_by:lead,assigned_at:'2026-09-10T17:00:00Z',rescinded_at:null,rescind_reason:null},{id:'s2',attendance_id:'a2',meeting_id:'m1',student_id:'other',category:'Other',quantity:5,explanation:'Reviewed',assigned_by:lead,assigned_at:'2026-09-10T17:00:00Z',rescinded_at:null,rescind_reason:null}];
 await page.goto('/#attendance');await expect(page.getByRole('heading',{name:'Attendance · needs attention'})).toBeVisible();
 await expect(page.getByText('Mentor discussion and parent / guardian contact required',{exact:true})).toBeVisible();await expect(page.getByText('Leadership participation review required',{exact:true})).toBeVisible();
 await page.getByLabel('Member name').fill('Alex');await page.locator('.att-record > summary').filter({hasText:'Alex Student'}).click();
 await expect(page.getByRole('region',{name:'Alex Student attendance summary'})).toContainText('Software Lead');await expect(page.getByRole('region',{name:'Alex Student attendance summary'})).not.toContainText('Jordan Five');
 await page.screenshot({path:`test-results/policy-dashboard-${width}.png`,fullPage:true});
 await page.locator('.att-tabs a[href="#attendance/strikes"]').click();await page.getByLabel('Find member with notices').fill('Jordan');
 await expect(page.getByRole('heading',{name:'Jordan Five · 5 active attendance notices'})).toBeVisible();await expect(page.getByRole('heading',{name:'Alex Student · 2 active attendance notices'})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});

test('Program Manager student can review another member without meeting-management controls',async({page})=>{
 const {data,calls}=await mock(page,'student');
 data.policy={user_id:student,can_review:true,can_review_requests:true,can_read_team:true,can_manage_meetings:false,strike_year_start:'2026-01-01T00:00:00Z',people:[],warnings:[]};
 data.attendance[0].student_id=lead;data.attendance[0].notice_at='2026-09-09T12:00:00Z';data.attendance[0].notice_reason='School activity';data.attendance[0].review_status='pending';
 data.members.push({student_id:lead,display_name:'Lee Lead',member_status:'registered',team_area:''});
 await page.goto('/#attendance/calendar');await expect(page.getByRole('button',{name:'New meeting',exact:true})).toHaveCount(0);await expect(page.getByText('Roster tools',{exact:true})).toHaveCount(0);
 await page.locator('.att-tabs a[href="#attendance/notices"]').click();await page.getByLabel('Review reason').fill('School confirmation checked');await page.getByRole('button',{name:'Excuse',exact:true}).click();
 await expect.poll(()=>calls.at(-1)?.p.review_status).toBe('excused');expect(calls.at(-1).p.physical_status).toBeUndefined();expect(calls.at(-1).p.attendance_id).toBe('a1');
});

for(const width of [390,768,1440])test(`UI sweep Attendance review queue and calendar navigation ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data,calls}=await mock(page,'mentor');
 data.policy={user_id:lead,can_review:true,can_review_requests:true,can_read_team:true,can_manage_meetings:true,strike_year_start:'2026-01-01T00:00:00Z',people:[],warnings:[]};
 data.attendance[0].review_status='pending';data.attendance[0].notice_at='2026-09-09T12:00:00Z';data.attendance[0].notice_reason='School activity';
 await page.goto('/#attendance');await expect(page.locator('.att-leadership-stats>span')).toHaveCount(5);
 await page.screenshot({path:`test-results/ui-review-attendance-dashboard-${width}.png`,fullPage:true});
 const queue=page.getByRole('region',{name:'Attendance review queue'});
 await expect(queue.getByRole('link',{name:/1 attendance requests need review/})).toBeVisible();
 await queue.getByRole('link').click();await expect(page).toHaveURL(/#attendance\/notices$/);
 await expect(page.getByText('School activity',{exact:true})).toBeVisible();
 await page.goto('/#attendance/calendar');await page.getByRole('button',{name:'Month',exact:true}).click();
 await expect(page.locator('.att-weekdays>span')).toHaveCount(7);await expect(page.getByRole('heading',{name:'September 2026',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Next period',exact:true}).click();await expect(page.getByRole('heading',{name:'October 2026',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Today',exact:true}).click();await expect(page.getByRole('heading',{name:'September 2026',exact:true})).toBeVisible();
 await page.screenshot({path:`test-results/ui-review-attendance-calendar-${width}.png`,fullPage:true});
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();await dialog.press('Escape');await expect(dialog).toHaveCount(0);
 expect(calls).toHaveLength(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for(const width of [390,1440])test(`Attendance pending check-in feedback and recovery ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {calls}=await mock(page);await page.goto('/#attendance/calendar');await page.getByRole('button',{name:/Preseason build/}).click();
 const dialog=page.getByRole('dialog');await dialog.getByLabel('6-digit meeting code').fill('000000');
 let release!:()=>void;const pending=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/rest/v1/rpc/team_attendance_check_in',async route=>{await pending;await route.fallback();});
 await dialog.getByRole('button',{name:'Check in',exact:true}).click();
 try{
  await expect(dialog.getByRole('status')).toHaveText('Updating attendance…');await expect(dialog.getByRole('button',{name:'Check in',exact:true})).toBeDisabled();await expect(dialog.getByRole('button',{name:'Close',exact:true})).toBeDisabled();
  await dialog.press('Escape');await expect(dialog).toBeVisible();
 }finally{release();}
 await expect(dialog.getByRole('alert')).toContainText('Invalid meeting code');await expect(dialog.locator('.att-progress')).toHaveCount(0);await expect(dialog.getByLabel('6-digit meeting code')).toHaveValue('000000');
 await dialog.getByLabel('6-digit meeting code').fill('123456');await dialog.getByRole('button',{name:'Check in',exact:true}).click();await expect(dialog.getByRole('status')).toHaveText('Check-in recorded');
 expect(calls).toEqual([{meeting_id:'m1',code:'000000'},{meeting_id:'m1',code:'123456'}]);await dialog.getByRole('button',{name:'Close',exact:true}).click();await expect(dialog).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for (const width of [390, 1440]) {
  test(`Attendance duplicate check-in reports no new check-in ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { data } = await mock(page);
    await page.route('**/rest/v1/rpc/team_attendance_check_in', async route => {
      // Another tab already checked in while this tab still showed the form.
      data.attendance[0].physical_status = 'present';
      data.attendance[0].checked_in_at = '2026-09-10T17:03:00Z';
      await route.fulfill({ json: { status: 'already_recorded', message: 'Attendance already recorded' } });
    });
    await page.goto('/#attendance/calendar');
    await page.getByRole('button', { name: /Preseason build/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('6-digit meeting code').fill('000000');
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(dialog.getByText('Attendance already recorded. No new check-in was made.', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Check-in recorded', { exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Check in', exact: true })).toHaveCount(0);
  });

  test(`Attendance lockout explains retry and preserves the six-digit form ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mock(page);
    await page.route('**/rest/v1/rpc/team_attendance_check_in', route => route.fulfill({ json: {
      status: 'rate_limited', error: 'Too many attempts. Try again in 15 minutes or contact leadership.', retry_at: '2026-09-10T17:25:00Z',
    } }));
    await page.goto('/#attendance/calendar');
    await page.getByRole('button', { name: /Preseason build/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('6-digit meeting code').fill('000000');
    await dialog.getByRole('button', { name: 'Check in', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText('Too many attempts. Try again at');
    await expect(dialog.getByRole('alert')).toContainText('or contact leadership.');
    await expect(dialog.getByLabel('6-digit meeting code')).toHaveValue('000000');
    await expect(dialog.getByRole('button', { name: 'Check in', exact: true })).toBeEnabled();
    await expect(dialog.getByText('Check-in recorded', { exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

for(const width of [390,1440]) {
 test(`upcoming meeting editing and student how-to ${width}`,async({page})=>{
  await page.setViewportSize({width,height:900});
  const {data,calls}=await mock(page,'lead');
  await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));
  await page.goto('/#attendance/calendar');
  await page.getByRole('button',{name:/Preseason build/}).click();
  const dialog=page.getByRole('dialog',{name:'Meeting details'});
  await dialog.getByRole('button',{name:'Edit meeting',exact:true}).click();
  const form=dialog.getByRole('form',{name:'Edit meeting'});
  await form.getByLabel('Meeting title').fill('Updated build meeting');
  await form.getByLabel('Meeting type').selectOption('other');
  await form.getByLabel('Meeting start',{exact:true}).fill('2026-09-11T23:00');
  await form.getByLabel('Meeting end',{exact:true}).fill('2026-09-12T02:00');
  await expect(form.getByText('This meeting only.',{exact:false})).toBeVisible();
  await expect(form.getByRole('button',{name:'Save meeting',exact:true})).toBeDisabled();
  await form.getByRole('checkbox',{name:'I reviewed the new schedule and will tell attendees about the change.',exact:true}).check();
  await form.getByLabel('Meeting title').scrollIntoViewIfNeeded();
  await page.screenshot({path:`test-results/attendance-edit-fields-${width}.png`});
  await form.getByRole('button',{name:'Save meeting',exact:true}).scrollIntoViewIfNeeded();
  await page.screenshot({path:`test-results/attendance-edit-review-${width}.png`});
  await form.getByRole('button',{name:'Save meeting',exact:true}).click();
  await expect(dialog.getByText('Meeting saved. Only this meeting was changed.')).toBeVisible();
  await expect(dialog.getByRole('heading',{name:'Updated build meeting',exact:true})).toBeVisible();
  expect(calls.filter(c=>c.p?.title==='Updated build meeting')).toHaveLength(1);
  expect(calls.at(-1).p).toMatchObject({meeting_id:'m1',version:1,meeting_type:'other',acknowledge_schedule_change:true});
  expect(data.meetings[0].check_in_open).toBe(false);
  expect(data.attendance[0].physical_status).toBe('pending');
  expect(data.meetings[0].requirement).toBe('registered');
  expect(calls.at(-1).p).not.toHaveProperty('required_student_ids');
  expect(calls.at(-1).p).not.toHaveProperty('expected_required_student_ids');
  expect(calls.at(-1).p).not.toHaveProperty('acknowledge_roster_change');
  await dialog.getByRole('link',{name:'How to use Attendance →'}).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'How to use Attendance',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'For meeting leadership: edit an upcoming meeting'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'When you arrive'})).toBeVisible();
  expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true);
  await expect(page.getByRole('heading',{name:'How to use Attendance',exact:true})).toBeInViewport();
  await page.screenshot({path:`test-results/attendance-how-to-${width}.png`});
  await page.goBack();await expect(dialog).toHaveCount(0);await expect(page.getByRole('heading',{name:'Meeting calendar'})).toBeVisible();
 });
}
test('meeting edit cancel, Escape and navigation discard the draft without sending',async({page})=>{
 const {calls}=await mock(page,'lead');await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));await page.goto('/#attendance/calendar');
 const open=async()=>{await page.getByRole('button',{name:/Preseason build/}).click();await page.getByRole('button',{name:'Edit meeting',exact:true}).click();};
 await open();await page.getByLabel('Meeting title').fill('Discard me');await page.getByRole('button',{name:'Cancel',exact:true}).click();
 await expect(page.getByRole('form',{name:'Edit meeting'})).toHaveCount(0);await page.getByRole('button',{name:'Edit meeting',exact:true}).click();await expect(page.getByLabel('Meeting title')).toHaveValue('Preseason build');
 await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
 await open();await expect(page.getByLabel('Meeting title')).toHaveValue('Preseason build');expect(calls).toEqual([]);
});
test('meeting edit failure preserves draft and explicit refresh/reload resolves stale version',async({page})=>{
 const {data,calls,handleRequest}=await mock(page,'lead');await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();await page.getByRole('button',{name:'Edit meeting',exact:true}).click();await page.getByLabel('Meeting title').fill('My draft');
 let first=true;
 await page.route('**/rpc/team_attendance_edit_meeting',async route=>{
  if(first){first=false;data.meetings[0].title='Another leader saved';data.meetings[0].version=2;await route.fulfill({status:409,json:{message:'Meeting changed. Refresh and reload the latest meeting before saving.'}});}
  else await handleRequest(route);
 });
 await page.getByRole('button',{name:'Save meeting',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Meeting changed');await expect(page.getByLabel('Meeting title')).toHaveValue('My draft');
 await page.getByRole('button',{name:'Refresh meeting',exact:true}).click();await expect(page.getByRole('button',{name:'Reload latest meeting',exact:true})).toBeVisible();
 await expect(page.getByLabel('Meeting title')).toHaveValue('My draft');await page.getByRole('button',{name:'Reload latest meeting',exact:true}).click();await expect(page.getByLabel('Meeting title')).toHaveValue('Another leader saved');
 await page.getByLabel('Meeting title').fill('My new draft');await page.getByRole('button',{name:'Save meeting',exact:true}).click();await expect(page.getByRole('dialog').getByText('Meeting saved. Only this meeting was changed.')).toBeVisible();expect(calls.at(-1).p.version).toBe(2);
});
test('students and student Program Managers get instructions without meeting-edit authority',async({page})=>{
 const {data}=await mock(page);data.policy={user_id:student,can_review:true,can_review_requests:true,can_read_team:true,can_manage_meetings:false,strike_year_start:null,people:[],warnings:[]};
 await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));await page.goto('/#attendance/calendar');await page.getByRole('button',{name:/Preseason build/}).click();
 await expect(page.getByRole('button',{name:'Edit meeting',exact:true})).toHaveCount(0);await page.getByRole('dialog').getByRole('link',{name:'How to use Attendance →'}).click();
 await expect(page.getByRole('heading',{name:'How to use Attendance',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'For meeting leadership: edit an upcoming meeting'})).toHaveCount(0);
});
test('meeting edits stop when the meeting starts, including an editor already open',async({page})=>{
 const {calls}=await mock(page,'lead');await page.clock.setFixedTime(new Date('2026-09-10T16:59:59Z'));await page.goto('/#attendance/calendar');await page.getByRole('button',{name:/Preseason build/}).click();await page.getByRole('button',{name:'Edit meeting',exact:true}).click();
 await page.getByLabel('Meeting title').fill('Too late');await page.clock.setFixedTime(new Date('2026-09-10T17:00:00Z'));
 await expect(page.getByLabel('Meeting title')).toBeDisabled();await expect(page.getByRole('button',{name:'Save meeting',exact:true})).toBeDisabled();
 await expect(page.getByRole('group',{name:'Required participants',exact:true}).getByRole('checkbox',{name:'Alex Student',exact:true})).toBeDisabled();
 await expect(page.getByRole('button',{name:'All active',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.getByRole('button',{name:'Edit meeting',exact:true})).toHaveCount(0);expect(calls).toEqual([]);
});
test('successful meeting edit with failed refresh keeps draft and identifies saved result',async({page})=>{
 const {data,handleRequest}=await mock(page,'lead');await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();await page.getByRole('button',{name:'Edit meeting',exact:true}).click();await page.getByLabel('Meeting title').fill('Saved despite refresh failure');
 let fail=true;await page.route('**/rest/v1/team_meetings?*',async route=>{if(fail){fail=false;await route.fulfill({status:500,json:{message:'Synthetic read failure'}});}else await handleRequest(route);});
 await page.getByRole('button',{name:'Save meeting',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Meeting saved, but the refreshed view could not be loaded');
 await expect(page.getByLabel('Meeting title')).toHaveValue('Saved despite refresh failure');expect(data.meetings[0].title).toBe('Saved despite refresh failure');
 await page.getByRole('button',{name:'Refresh meeting',exact:true}).click();await page.getByRole('button',{name:'Reload latest meeting',exact:true}).click();
 await expect(page.getByRole('button',{name:'Save meeting',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.getByRole('dialog').getByRole('heading',{name:'Saved despite refresh failure',exact:true})).toBeVisible();
});

// Synthetic team data deliberately starts with somebody else's record. A personal
// request must never depend on row ordering or the leadership review permission.
const otherRequester = "00000000-0000-0000-0000-000000000004";
function personalRequestFixture(data: Data, userId: string, reviewer = false) {
  const meeting = data.meetings[0], attendance = data.attendance[0], snapshot = data.snapshots[0];
  data.policy = {
    user_id: userId, can_review: reviewer, can_review_requests: reviewer, can_read_team: userId === lead || reviewer,
    can_manage_meetings: userId === lead, strike_year_start: null, people: [], warnings: [],
    can_participate: true, can_review_program_manager_requests: false, mentor_review_required_for: reviewer ? [userId] : [],
  };
  data.meetings = [
    { ...meeting, status: "draft", check_in_open: false, code_expires_at: null },
    { ...meeting, id: "m-own-second", title: "Optional design session", requirement: "optional", starts_at: "2026-09-11T17:00:00Z", ends_at: "2026-09-11T19:00:00Z", status: "draft", check_in_open: false },
    { ...meeting, id: "m-other-only", title: "Other member meeting" },
    { ...meeting, id: "m-ended", title: "Ended roster meeting", starts_at: "2026-09-08T17:00:00Z", ends_at: "2026-09-08T19:00:00Z" },
    { ...meeting, id: "m-finalized", title: "Completed roster meeting", status: "finalized" },
  ];
  data.attendance = [
    { ...attendance, id: "a-other", student_id: otherRequester, notice_type: "absent", notice_at: "2026-09-08T12:00:00Z", notice_reason: "Another member private request", review_status: "pending" },
    { ...attendance, id: "a-own", student_id: userId },
    { ...attendance, id: "a-own-second", meeting_id: "m-own-second", student_id: userId, notice_type: "late", notice_at: "2026-09-08T12:00:00Z", notice_reason: "My existing synthetic request", review_status: "pending", expected_at: "2026-09-11T17:30:00Z" },
    { ...attendance, id: "a-other-only", meeting_id: "m-other-only", student_id: otherRequester },
    { ...attendance, id: "a-ended", meeting_id: "m-ended", student_id: userId },
    { ...attendance, id: "a-finalized", meeting_id: "m-finalized", student_id: userId },
  ];
  data.snapshots = data.attendance.map(a => ({ ...snapshot, meeting_id: a.meeting_id, student_id: a.student_id, required: a.meeting_id !== "m-own-second" }));
  data.members = [
    { student_id: otherRequester, display_name: "Jordan Synthetic", member_status: "registered", team_area: "Build" },
    { student_id: userId, display_name: userId === lead ? "Lee Lead" : "Alex Student", member_status: "registered", team_area: "Build" },
  ];
}
async function localInput(_page: Page, iso: string) {
  return noticeTimeInput(iso);
}
async function assertPersonalRequestControls(page: Page) {
  const workspace = page.locator(".attendance-section");
  for (const name of ["Excuse", "Deny", "Save attendance review", "Assign attendance notice", "Edit meeting", "Rotate check-in code", "Complete attendance"]) {
    await expect(workspace.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  await expect(workspace.getByLabel("Review reason", { exact: true })).toHaveCount(0);
  await expect(workspace.getByText("Attendance corrections & notices", { exact: true })).toHaveCount(0);
  await expect(workspace.getByRole("group", { name: "Live roster filter" })).toHaveCount(0);
  await expect(workspace.getByText("Another member private request", { exact: true })).toHaveCount(0);
}
async function openPersonalRequest(page: Page, meetingId = "m1") {
  await page.getByRole("combobox", { name: "Meeting for my request", exact: true }).selectOption(meetingId);
  await page.getByRole("button", { name: "Report my attendance issue", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Meeting details" });
  await expect(dialog).toBeVisible();
  return dialog;
}
const leadershipRequestPersonas = [
  { name: "lead", role: "lead", reviewer: false },
  { name: "student Program Manager", role: "student", reviewer: true },
  { name: "lead Program Manager", role: "lead", reviewer: true },
  { name: "mentor-role Program Manager", role: "mentor", reviewer: true },
  { name: "admin-role Program Manager", role: "admin", reviewer: true },
  { name: "admin-role Operations Lead", role: "admin", reviewer: false },
] as const;
for (const width of [390, 1440]) {
  for (const persona of leadershipRequestPersonas) {
    test(`personal attendance requests: ${persona.name} owns absent, late, early and edits ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const { data, calls } = await mock(page, persona.role, { configure: (data, id) => personalRequestFixture(data, id, persona.reviewer) });
      await page.clock.setFixedTime(new Date("2026-09-09T15:00:00Z"));
      const otherBefore = structuredClone(data.attendance.filter(a => a.id !== "a-own"));
      await page.goto("/#attendance/my-requests");
      const personalTab = page.locator('.att-tabs a[href="#attendance/my-requests"]');
      await expect(personalTab).toHaveAttribute("aria-current", "page");
      await expect(personalTab).toContainText("My Requests");
      await expect(personalTab.locator("span")).toHaveText("1");
      await expect(page.locator('.att-tabs a[href="#attendance/notices"]')).toContainText("Absence & Schedule Requests");
      await expect(page.locator(".att-request-card")).toHaveCount(1);
      await expect(page.locator(".att-request-card")).toContainText("My existing synthetic request");
      expect(await page.getByRole("combobox", { name: "Meeting for my request", exact: true }).locator("option").evaluateAll(options => options.map(o => (o as HTMLOptionElement).value).filter(Boolean))).toEqual(["m1", "m-own-second"]);
      await assertPersonalRequestControls(page);
      const dialog = await openPersonalRequest(page);
      await expect(dialog.getByRole("heading", { name: "Preseason build", exact: true })).toBeVisible();
      await expect(dialog.getByText("Meeting controls", { exact: true })).toHaveCount(0);
      for (const [index, kind] of (["absent", "late", "early", "early"] as const).entries()) {
        await dialog.getByText(index ? "Edit request" : "Report attendance issue", { exact: true }).click();
        const form = dialog.locator(".att-report-issue form");
        await form.getByLabel("How will your attendance be affected?").selectOption(kind);
        const planned = kind === "late" ? "2026-09-10T17:45:00.000Z" : "2026-09-10T18:15:00.000Z";
        if (kind !== "absent") await form.getByLabel(kind === "late" ? "Expected arrival" : "Expected departure", { exact: true }).fill(await localInput(page, planned));
        const reason = index === 3 ? "Updated departure arrangement" : `My synthetic ${kind} request`;
        await form.getByRole("textbox", { name: "Reason", exact: true }).fill(reason);
        await form.getByRole("button", { name: "Report an attendance issue", exact: true }).click();
        await expect(dialog.getByText("Attendance request submitted for leadership review", { exact: true })).toBeVisible();
        await expect(dialog.getByRole("textbox", { name: "Reason", exact: true })).not.toBeVisible();
        expect(calls).toHaveLength(index + 1);
        expect(calls[index]).toEqual({ p: { meeting_id: "m1", version: index + 1, notice_type: kind, expected_at: kind === "absent" ? null : planned, reason } });
        await expect(dialog.locator(".att-request-reason")).toHaveText(reason);
        await assertPersonalRequestControls(page);
      }
      const own = data.attendance.find(a => a.id === "a-own")!;
      expect(own).toMatchObject({ physical_status: "pending", review_status: "pending", checked_in_at: null, left_at: null, version: 5 });
      expect(data.attendance.filter(a => a.id !== "a-own")).toEqual(otherBefore);
      expect(data.strikes).toEqual([]);
      await dialog.screenshot({ path: `test-results/attendance-self-requests-dialog-${persona.name.replaceAll(" ", "-")}-${width}.png` });
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.locator(".att-request-card")).toHaveCount(2);
      await expect(personalTab.locator("span")).toHaveText("2");
      await page.locator(".att-request-card").filter({ hasText: "Updated departure arrangement" }).getByRole("button", { name: "Open meeting", exact: true }).click();
      await expect(dialog.locator(".att-request-reason")).toHaveText("Updated departure arrangement");
      await assertPersonalRequestControls(page);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await page.screenshot({ path: `test-results/attendance-self-requests-page-${persona.name.replaceAll(" ", "-")}-${width}.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

      // The leadership queue and calendar continue to use their own controls.
      await page.locator('.att-tabs a[href="#attendance/notices"]').click();
      await expect(page.getByRole("heading", { name: "Absence & Schedule Requests", exact: true })).toBeVisible();
      await expect(page.getByRole("combobox", { name: "Meeting for my request", exact: true })).toHaveCount(0);
      const otherCard = page.locator(".att-request-card").filter({ hasText: "Another member private request" });
      await expect(otherCard).toBeVisible();
      await expect(otherCard.getByText("Attendance corrections & notices", { exact: true })).toBeVisible();
      if (persona.reviewer) {
        await otherCard.getByLabel("Review reason", { exact: true }).fill("Synthetic confirmation checked");
        await otherCard.getByRole("button", { name: "Excuse", exact: true }).click();
        await expect.poll(() => calls.at(-1)?.p.attendance_id).toBe("a-other");
        expect(calls.at(-1)).toMatchObject({ action: "attendance", p: { review_status: "excused" } });
        expect(own.review_status).toBe("pending");
      } else {
        await expect(otherCard.getByRole("button", { name: "Excuse", exact: true })).toHaveCount(0);
      }
      await page.locator('.att-tabs a[href="#attendance/calendar"]').click();
      await expect(page.getByRole("button", { name: "New meeting", exact: true })).toHaveCount(persona.role !== "student" ? 1 : 0);
      await page.getByRole("button", { name: /Preseason build/ }).click();
      await expect(dialog.getByRole("group", { name: "Live roster filter" })).toBeVisible();
      await expect(dialog.getByText("Meeting controls", { exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Edit meeting", exact: true })).toHaveCount(persona.role !== "student" ? 1 : 0);
      expect(errors).toEqual([]);
    });

    test(`personal attendance requests: checked-in ${persona.name} can request early departure ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const { data, calls } = await mock(page, persona.role, { configure: (data, id) => {
        personalRequestFixture(data, id, persona.reviewer);
        Object.assign(data.attendance.find(a => a.id === "a-own")!, { physical_status: "present", checked_in_at: "2026-09-10T17:00:00Z" });
        data.meetings[0].status = "closed";
      } });
      const otherBefore = structuredClone(data.attendance[0]);
      await page.goto("/#attendance/my-requests");
      const dialog = await openPersonalRequest(page);
      await expect(dialog.getByText("You're checked in", { exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Check out", exact: true })).toBeVisible();
      await dialog.getByText("Report attendance issue", { exact: true }).click();
      await expect(dialog.getByLabel("How will your attendance be affected?").locator("option")).toHaveCount(1);
      await expect(dialog.getByLabel("How will your attendance be affected?")).toHaveValue("early");
      await dialog.getByLabel("Expected departure", { exact: true }).fill(await localInput(page, "2026-09-10T18:00:00Z"));
      await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("My appointment after arrival");
      await dialog.getByRole("button", { name: "Report an attendance issue", exact: true }).click();
      await expect(dialog.getByText("Early departure requested · Pending", { exact: true })).toBeVisible();
      await assertPersonalRequestControls(page);
      expect(calls).toEqual([{ p: { meeting_id: "m1", version: 1, notice_type: "early", expected_at: "2026-09-10T18:00:00.000Z", reason: "My appointment after arrival" } }]);
      expect(data.attendance.find(a => a.id === "a-own")).toMatchObject({ physical_status: "present", checked_in_at: "2026-09-10T17:00:00Z", left_at: null, review_status: "pending" });
      await dialog.screenshot({ path: `test-results/attendance-self-requests-checked-in-${persona.name.replaceAll(" ", "-")}-${width}.png` });
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await page.locator('.att-tabs a[href="#attendance/calendar"]').click();
      const current = page.getByRole("region", { name: "Your current attendance" });
      await expect(current.getByRole("button", { name: "Check out", exact: true })).toBeVisible();
      await current.getByRole("button", { name: "Check out", exact: true }).click();
      await current.getByRole("button", { name: "Confirm check-out", exact: true }).click();
      await expect(current.getByText("Checked out", { exact: true })).toBeVisible();
      expect(calls.at(-1)).toEqual({ meeting_id: "m1" });
      expect(data.attendance.find(a => a.id === "a-own")).toMatchObject({ physical_status: "left_early", review_status: "pending" });
      expect(data.attendance[0]).toEqual(otherBefore);
      expect(data.strikes).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

for (const width of [390, 1440]) {
  test(`personal attendance requests: ordinary student keeps My Requests route ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await mock(page, "student", { configure: (data, id) => personalRequestFixture(data, id) });
    await page.clock.setFixedTime(new Date("2026-09-09T15:00:00Z"));
    await page.goto("/#attendance/notices");
    await expect(page.locator('.att-tabs a[href="#attendance/notices"]')).toContainText("My Requests");
    await expect(page.locator('.att-tabs a[href="#attendance/my-requests"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Absence & Schedule Requests/ })).toHaveCount(0);
    await assertPersonalRequestControls(page);
    await expect(page.locator(".att-request-card")).toHaveCount(1);
    const dialog = await openPersonalRequest(page);
    await dialog.getByText("Report attendance issue", { exact: true }).click();
    await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Ordinary student request");
    await dialog.getByRole("button", { name: "Report an attendance issue", exact: true }).click();
    await expect(dialog.getByText("Absence requested · Pending", { exact: true })).toBeVisible();
    expect(calls).toEqual([{ p: { meeting_id: "m1", version: 1, notice_type: "absent", expected_at: null, reason: "Ordinary student request" } }]);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("link", { name: "Calendar", exact: true }).click();
    await page.getByRole("button", { name: /Preseason build/ }).click();
    await expect(dialog.getByText("Edit request", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("group", { name: "Live roster filter" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "New meeting", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
for (const role of ["mentor", "admin"]) {
  test(`personal attendance requests: ${role} retains review queue without a student request tab`, async ({ page }) => {
    const { calls } = await mock(page, role);
    await page.goto("/#attendance/my-requests");
    await expect(page.getByRole("heading", { name: "Attendance · needs attention", exact: true })).toBeVisible();
    await expect(page.locator(".att-tabs").getByRole("link", { name: /My Requests/ })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Meeting for my request", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Report my attendance issue", exact: true })).toHaveCount(0);
    await page.locator('.att-tabs a[href="#attendance/notices"]').click();
    await expect(page.getByRole("heading", { name: "Absence & Schedule Requests", exact: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Meeting for my request", exact: true })).toHaveCount(0);
    expect(calls).toEqual([]);
  });
}
for (const account of [{ role: "lead", active: false }, { role: "student", active: false }, { role: "readonly", active: true }]) {
  test(`personal attendance requests: ${account.active ? "active" : "inactive"} ${account.role} cannot access personal or review controls`, async ({ page }) => {
    const { calls } = await mock(page, account.role, { active: account.active });
    for (const route of ["my-requests", "notices"]) {
      await page.goto(`/#attendance/${route}`);
      await expect(page.locator(".attendance-section").getByRole("alert")).toContainText("Attendance access requires an active student or leadership account.");
      await expect(page.getByRole("navigation", { name: "Attendance views" })).toHaveCount(0);
      await expect(page.getByRole("combobox", { name: "Meeting for my request", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Report my attendance issue", exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Excuse", exact: true })).toHaveCount(0);
    }
    expect(calls).toEqual([]);
  });
}

test("personal attendance requests: empty own roster cannot borrow another member's meeting", async ({ page }) => {
  const { calls } = await mock(page, "lead");
  await page.goto("/#attendance/my-requests");
  await expect(page.getByText("No upcoming or in-progress meetings on your roster. Contact leadership if a meeting is missing or has already ended.", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Meeting for my request", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Report my attendance issue", exact: true })).toHaveCount(0);
  expect(calls).toEqual([]);
});

for (const [index, persona] of leadershipRequestPersonas.entries()) {
  test(`personal attendance requests: ${persona.name} pending, stale draft, reopen and navigation recovery`, async ({ page }) => {
    await page.setViewportSize({ width: index ? 1440 : 390, height: 900 });
    const { data, calls, handleRequest } = await mock(page, persona.role, { configure: (data, id) => personalRequestFixture(data, id, persona.reviewer) });
    await page.clock.setFixedTime(new Date("2026-09-09T15:00:00Z"));
    await page.goto("/#attendance/my-requests");
    const dialog = await openPersonalRequest(page);
    await dialog.getByText("Report attendance issue", { exact: true }).click();
    await dialog.getByLabel("How will your attendance be affected?").selectOption("late");
    const expected = await localInput(page, "2026-09-10T17:45:00Z");
    await dialog.getByLabel("Expected arrival", { exact: true }).fill(expected);
    await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Keep my unsent synthetic draft");
    const attempts: unknown[] = [];
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    await page.route("**/rpc/team_attendance_request", async route => {
      attempts.push(route.request().postDataJSON());
      if (attempts.length === 1) {
        await pending;
        Object.assign(data.attendance.find(a => a.id === "a-own")!, { version: 2, notice_type: "absent", notice_at: "2026-09-09T14:00:00Z", notice_reason: "Saved in another tab", review_status: "pending" });
        await route.fulfill({ status: 409, json: { message: "Attendance changed. Refresh and try again." } });
      } else await handleRequest(route);
    });
    const submit = dialog.getByRole("button", { name: "Report an attendance issue", exact: true });
    await submit.click();
    try {
      await expect(dialog.getByRole("status")).toHaveText("Updating attendance…");
      await expect(submit).toBeDisabled();
      await expect(dialog.getByRole("textbox", { name: "Reason", exact: true })).toBeDisabled();
      await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeDisabled();
      await submit.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
      await dialog.press("Escape");
      await expect(dialog).toBeVisible();
      expect(attempts).toHaveLength(1);
    } finally { release(); }
    await expect(dialog.getByRole("alert")).toContainText("Attendance changed");
    await expect(dialog.getByRole("textbox", { name: "Reason", exact: true })).toHaveValue("Keep my unsent synthetic draft");
    await expect(dialog.getByLabel("How will your attendance be affected?")).toHaveValue("late");
    await expect(dialog.getByLabel("Expected arrival", { exact: true })).toHaveValue(expected);
    await expect(submit).toBeEnabled();
    await expect(dialog.locator(".att-progress")).toHaveCount(0);
    expect(calls).toEqual([]);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.locator(".att-request-card").filter({ hasText: "Saved in another tab" })).toBeVisible();
    await openPersonalRequest(page);
    await dialog.getByText("Edit request", { exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Reason", exact: true })).toHaveValue("Saved in another tab");
    await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Retry after refreshing the latest request");
    await submit.click();
    await expect(dialog.getByText("Absence requested · Pending", { exact: true })).toBeVisible();
    expect(attempts).toHaveLength(2);
    expect(calls).toEqual([{ p: { meeting_id: "m1", version: 2, notice_type: "absent", expected_at: null, reason: "Retry after refreshing the latest request" } }]);
    // The pending heading already existed before this save. Wait for the completed
    // refresh before opening the new version's collapsed request form.
    await expect(dialog.getByRole("status")).toHaveText("Attendance request submitted for leadership review");
    await expect(dialog.locator(".att-progress")).toHaveCount(0);
    await dialog.getByText("Edit request", { exact: true }).click();
    await dialog.getByRole("textbox", { name: "Reason", exact: true }).fill("Navigation should discard this unsent draft");
    await dialog.getByRole("link", { name: "How to use Attendance →", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "How to use Attendance", exact: true })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/#attendance\/my-requests$/);
    await expect(dialog).toHaveCount(0);
    await openPersonalRequest(page);
    await dialog.getByText("Edit request", { exact: true }).click();
    await expect(dialog.getByRole("textbox", { name: "Reason", exact: true })).toHaveValue("Retry after refreshing the latest request");
    await dialog.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.goForward();
    await expect(page.getByRole("heading", { name: "How to use Attendance", exact: true })).toBeVisible();
    expect(attempts).toHaveLength(2);
  });

  test(`personal attendance requests: ${persona.name} only loads and shows their own meeting history`, async ({ page }) => {
    const { data, calls } = await mock(page, persona.role, { configure: (data, id) => {
      personalRequestFixture(data, id, persona.reviewer);
      data.history = [
        { id: 1, meeting_id: "m1", student_id: otherRequester, entity: "team_attendance", action: "Other member audit entry", performed_by: otherRequester, performed_at: "2026-09-09T12:00:00Z", before_data: null, after_data: { reason: "Another member private history" } },
        { id: 2, meeting_id: "m1", student_id: id, entity: "team_attendance", action: "My own audit entry", performed_by: id, performed_at: "2026-09-09T12:00:00Z", before_data: null, after_data: { reason: "My synthetic history" } },
      ];
    } });
    const historyQueries: URL[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/team_attendance_history")) historyQueries.push(url);
    });
    await page.goto("/#attendance/my-requests");
    const dialog = await openPersonalRequest(page);
    await dialog.getByText("History & attendance notices", { exact: true }).click();
    await dialog.getByRole("button", { name: "View my history · Preseason build", exact: true }).click();
    await expect(dialog.locator("summary").filter({ hasText: "My own audit entry" })).toBeVisible();
    await expect(dialog).not.toContainText("Other member audit entry");
    await expect(dialog).not.toContainText("Another member private history");
    expect(historyQueries.at(-1)?.searchParams.get("meeting_id")).toBe("eq.m1");
    expect(historyQueries.at(-1)?.searchParams.get("student_id")).toBe(`eq.${data.policy!.user_id}`);
    expect(calls).toEqual([]);
  });
}

for (const reviewer of ['student','lead','mentor']) {
 test(`Program Manager requests show lead-coach-only review controls to ${reviewer} reviewer`,async({page})=>{
  const {data,calls}=await mock(page,reviewer,{configure:(data,id)=>{
   personalRequestFixture(data,id,true);
   data.policy!.can_review_program_manager_requests=reviewer==='mentor';
   data.policy!.mentor_review_required_for=[id,otherRequester];
   data.members[0].display_name='Morgan Program Manager';
   data.attendance[0].notice_reason='Program Manager appointment';
  }});
  await page.goto('/#attendance/notices');
  const card=page.locator('.att-request-card').filter({hasText:'Program Manager appointment'});
  await expect(card.getByText('Awaiting lead coach review',{exact:true})).toBeVisible();
  if(reviewer==='mentor') {
   await card.getByLabel('Review reason',{exact:true}).fill('Mentor checked the request');
   await card.getByRole('button',{name:'Excuse',exact:true}).click();
   await expect.poll(()=>calls).toEqual([{action:'attendance',p:{meeting_id:'m1',attendance_id:'a-other',version:1,review_status:'excused',left_at:null,explanation:'Mentor checked the request'}}]);
   expect(data.attendance[0]).toMatchObject({review_status:'excused',reviewed_by:lead});
  } else {
   for(const name of ['Excuse','Deny']) await expect(card.getByRole('button',{name,exact:true})).toHaveCount(0);
   await card.getByText('Attendance corrections & notices',{exact:true}).click();
   await expect(card.getByLabel('Excuse status',{exact:true})).toHaveCount(0);
   expect(calls).toEqual([]);
  }
 });
}

test('Program Manager decision links show own decisions without changing the team pending filter',async({page})=>{
 await mock(page,'student',{configure:(data,id)=>{
  personalRequestFixture(data,id,true);
  Object.assign(data.attendance.find(a=>a.id==='a-own-second')!,{review_status:'excused',review_reason:'Mentor approved this request'});
 }});
 await page.goto('/#attendance/my-requests');
 await expect(page.getByRole('combobox',{name:'Request status',exact:true})).toHaveValue('all');
 await expect(page.getByText('Mentor approved this request',{exact:true})).toBeVisible();
 await page.getByRole('combobox',{name:'Request status',exact:true}).selectOption('excused');
 await page.locator('.att-tabs a[href="#attendance/notices"]').click();
 await expect(page.getByRole('combobox',{name:'Request status',exact:true})).toHaveValue('pending');
 await expect(page.getByText('Another member private request',{exact:true})).toBeVisible();
 await expect(page.getByText('Mentor approved this request',{exact:true})).toHaveCount(0);
 await page.locator('.att-tabs a[href="#attendance/my-requests"]').click();
 await expect(page.getByRole('combobox',{name:'Request status',exact:true})).toHaveValue('excused');
 await expect(page.getByText('Mentor approved this request',{exact:true})).toBeVisible();
});

for(const width of [390,1440])test(`member-scoped roster sync selects exact upcoming and in-progress IDs, preserves draft after denial, and never calls all-member sync ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const {calls}=await mock(page,'mentor',{configure:data=>{
  const m=data.meetings[0];m.status='draft';
  data.meetings=[m,
   {...m,id:'m-current',title:'In-progress team practice',requirement:'active',status:'open',starts_at:'2026-09-09T14:00:00Z',ends_at:'2026-09-09T16:00:00Z'},
   {...m,id:'m-active',title:'Active team practice',requirement:'active',starts_at:'2026-09-11T17:00:00Z',ends_at:'2026-09-11T19:00:00Z'},
   {...m,id:'m-optional',title:'Optional practice',requirement:'optional'},
   {...m,id:'m-area',title:'Area practice',requirement:'areas'},
   {...m,id:'m-selected',title:'Selected practice',requirement:'selected'},
   {...m,id:'m-past',title:'Past practice',starts_at:'2026-09-08T17:00:00Z',ends_at:'2026-09-08T19:00:00Z'},
   {...m,id:'m-ended',title:'Ended practice',starts_at:'2026-09-09T14:00:00Z',ends_at:'2026-09-09T15:00:00Z'},
   {...m,id:'m-closed',title:'Closed practice',status:'closed'},
   {...m,id:'m-finalized',title:'Finalized practice',status:'finalized'},
  ];
 }});
 await page.clock.setFixedTime(new Date('2026-09-09T15:00:00Z'));
 const attempts:any[]=[];
 await page.route('**/rpc/team_attendance_sync_participant_rosters',async route=>{
  attempts.push(route.request().postDataJSON());
  if(attempts.length===1)await route.fulfill({status:403,json:{message:'Leadership access required'}});
  else await route.fulfill({json:{added:1,promoted:0,skipped:0}});
 });
 await page.goto('/#attendance/roster');
 await page.locator('.att-record > summary').filter({hasText:'Alex Student'}).click();
 await page.getByText('Sync this member’s meetings',{exact:true}).click();
 const region=page.getByRole('region',{name:'Roster sync for Alex Student'});
 await expect(region).toBeVisible();
 expect(await region.locator('input[type=checkbox]').evaluateAll(nodes=>nodes.map(n=>(n as HTMLInputElement).value))).toEqual(['m-current','m1','m-active']);
 await region.locator('input[value=m1]').uncheck();
 await region.getByRole('button',{name:'Sync selected meetings',exact:true}).click();
 await expect(page.locator('.attendance-section').getByRole('alert')).toContainText('Leadership access required');
 await expect(region.locator('input[value=m-active]')).toBeChecked();
 await expect(region.locator('input[value=m-current]')).toBeChecked();
 await region.getByRole('button',{name:'Sync selected meetings',exact:true}).click();
 await expect(region.getByText('Added 1; newly required 0; preserved for review 0.',{exact:true})).toBeVisible();
 await expect(region.getByRole('button',{name:'Sync selected meetings',exact:true})).toBeDisabled();
 expect(attempts).toEqual([{student_id:student,meeting_ids:['m-current','m-active']},{student_id:student,meeting_ids:['m-current','m-active']}]);
 expect(calls).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('member-scoped roster sync rechecks scheduled end before submitting selected IDs',async({page})=>{
 await mock(page,'mentor',{configure:data=>{data.meetings[0].ends_at='2026-09-10T17:11:00Z';}});
 const attempts:any[]=[];
 await page.route('**/rpc/team_attendance_sync_participant_rosters',async route=>{
  attempts.push(route.request().postDataJSON());
  await route.fulfill({json:{added:1,promoted:0,skipped:0}});
 });
 await page.goto('/#attendance/roster');
 await page.locator('.att-record > summary').filter({hasText:'Alex Student'}).click();
 await page.getByText('Sync this member’s meetings',{exact:true}).click();
 const region=page.getByRole('region',{name:'Roster sync for Alex Student'});
 await expect(region.locator('input[value=m1]')).toBeChecked();
 await page.clock.setFixedTime(new Date('2026-09-10T17:11:00Z'));
 await region.getByRole('button',{name:'Sync selected meetings',exact:true}).click();
 await expect(page.locator('.attendance-section').getByRole('alert')).toHaveText('Choose 1–52 eligible upcoming or in-progress meetings.');
 expect(attempts).toEqual([]);
});

for (const width of [390,1440]) test(`ordinary mentor cannot decide requests but retains corrections and strikes ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const {calls}=await mock(page,'mentor',{configure:(data,id)=>{
  data.policy={user_id:id,can_review:true,can_review_requests:false,can_read_team:true,can_manage_meetings:true,can_review_program_manager_requests:false,mentor_review_required_for:[],strike_year_start:null,people:[],warnings:[]};
  Object.assign(data.attendance[0],{notice_type:'absent',notice_at:'2026-09-09T17:00:00Z',notice_reason:'Synthetic ordinary member request',review_status:'pending'});
 }});
 await page.goto('/#attendance/notices');
 const card=page.locator('.att-request-card').filter({hasText:'Synthetic ordinary member request'});
 for(const name of ['Excuse','Deny'])await expect(card.getByRole('button',{name,exact:true})).toHaveCount(0);
 await card.getByText('Attendance corrections & notices',{exact:true}).click();
 await expect(card.getByLabel('Excuse status',{exact:true})).toHaveCount(0);
 await expect(card.locator('summary').filter({hasText:/^Assign attendance notice$/})).toBeVisible();
 await card.getByText('Review / correct attendance',{exact:true}).click();
 await card.getByRole('combobox',{name:/^Attendance/}).selectOption('late');
 await card.getByLabel('Review / correction explanation',{exact:true}).fill('Synthetic physical correction only');
 await card.getByRole('button',{name:'Save attendance review',exact:true}).click();
 await expect.poll(()=>calls).toEqual([{action:'attendance',p:{meeting_id:'m1',attendance_id:'a1',version:1,physical_status:'late',left_at:null,explanation:'Synthetic physical correction only'}}]);
 expect(await page.evaluate(()=>document.body.scrollWidth<=innerWidth)).toBe(true);
});

function addAutomaticStrikeFixture(data: Data, id: string, physical = 'absent', review = 'none', required = true) {
 const a = {...data.attendance[0], id:`attendance-${id}`,student_id:id,physical_status:physical,review_status:review};
 data.attendance.push(a);data.snapshots.push({...data.snapshots[0],student_id:id,required});
 data.members.push({student_id:id,display_name:`Synthetic ${id}`,member_status:'registered',team_area:'Build'});
 return a;
}

for(const width of [390,1440])test(`automatic absence preview confirms exact count and supports cancel ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});
 const {data,calls}=await mock(page,'mentor',{configure(data){
  data.meetings[0].status='closed';data.meetings[0].check_in_open=false;
  addAutomaticStrikeFixture(data,'denied','absent','denied');
  addAutomaticStrikeFixture(data,'pending','pending','pending');
  addAutomaticStrikeFixture(data,'excused','absent','excused');
  addAutomaticStrikeFixture(data,'optional','absent','none',false);
  addAutomaticStrikeFixture(data,'late','late','denied');
  const prior=addAutomaticStrikeFixture(data,'prior');
  data.strikes.push({id:'prior-strike',attendance_id:prior.id,meeting_id:'m1',student_id:prior.student_id,category:'Unexcused Absence',quantity:1,source:'manual',explanation:'Synthetic reviewed absence',assigned_by:lead,assigned_at:'2026-09-10T19:00:00Z',rescinded_at:'2026-09-10T19:00:30Z',rescind_reason:'Synthetic prior decision'});
 }});
 await page.clock.setFixedTime(new Date('2026-09-10T19:01:00Z'));await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');
 const preview=dialog.getByRole('region',{name:'Automatic attendance notice preview'});
 await expect(preview).toContainText('Completing attendance will assign 2 automatic attendance notices');
 await expect(preview).toContainText('1 pending absence request skipped for now');
 await preview.getByText('Members receiving automatic attendance notices',{exact:true}).click();
 await expect(preview.getByRole('listitem')).toHaveText(['Alex Student','Synthetic denied']);
 const confirmations:string[]=[];
 page.once('dialog',async d=>{confirmations.push(d.message());await d.dismiss();});
 await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();
 expect(confirmations[0]).toContain('assign 2 automatic Unexcused Absence attendance notices');
 expect(confirmations[0]).toContain('1 pending absence request is skipped');
 expect(calls.filter(c=>c.action==='finalize')).toEqual([]);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();await expect(dialog).toHaveCount(0);
 await page.getByRole('button',{name:/Preseason build/}).click();
 await expect(preview).toContainText('Completing attendance will assign 2 automatic attendance notices');
 await dialog.screenshot({path:`test-results/automatic-absence-preview-${width}.png`});
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
 page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();
 await expect(dialog.locator('.att-badge.finalized')).toHaveText('Attendance complete');
 expect(calls.filter(c=>c.action==='finalize')).toEqual([{action:'finalize',p:{meeting_id:'m1',version:1,automatic_absence_strike_count:2,automatic_absence_strike_attendance_ids:['a1','attendance-denied']}}]);
 expect(data.strikes.filter(s=>s.source==='automatic_absence')).toHaveLength(2);
 await expect(preview).toHaveCount(0);await expect(dialog.getByRole('button',{name:'Complete attendance',exact:true})).toHaveCount(0);
 await dialog.getByRole('button',{name:'Close',exact:true}).click();await page.goto('/#attendance/strikes');
 await expect(page.locator('.att-badge').filter({hasText:/^Automatic$/})).toHaveCount(2);
});

test('automatic absence stale preview is rejected and refresh requires a new confirmation',async({page})=>{
 const {data,calls}=await mock(page,'mentor',{configure(data){data.meetings[0].status='closed';data.meetings[0].check_in_open=false;}});
 await page.clock.setFixedTime(new Date('2026-09-10T19:01:00Z'));await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');
 const preview=dialog.getByRole('region',{name:'Automatic attendance notice preview'});
 await expect(preview).toContainText('assign 1 automatic attendance notice');
 addAutomaticStrikeFixture(data,'newly-unexcused');
 page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();
 await expect(dialog.getByRole('alert')).toContainText('Automatic absence strike preview changed');
 expect(data.meetings[0].status).toBe('closed');expect(data.strikes).toEqual([]);
 await dialog.getByRole('button',{name:'Refresh attendance preview',exact:true}).click();
 await expect(preview).toContainText('assign 2 automatic attendance notices');
 expect(calls.filter(c=>c.action==='finalize')).toHaveLength(1);
 page.once('dialog',async d=>{expect(d.message()).toContain('assign 2 automatic Unexcused Absence attendance notices');await d.accept();});
 await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();
 await expect(dialog.locator('.att-badge.finalized')).toHaveText('Attendance complete');
 expect(calls.filter(c=>c.action==='finalize').map(c=>c.p.automatic_absence_strike_count)).toEqual([1,2]);
});

test('automatic absence completion blocks repeated clicks during its request',async({page})=>{
 const {calls,handleRequest}=await mock(page,'mentor',{configure(data){data.meetings[0].status='closed';data.meetings[0].check_in_open=false;}});
 await page.clock.setFixedTime(new Date('2026-09-10T19:01:00Z'));await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');
 let release!:()=>void;const held=new Promise<void>(resolve=>{release=resolve;});let received=0;
 await page.route('https://attendance-test.supabase.invalid/rest/v1/rpc/team_attendance_manage',async route=>{
  if(route.request().postDataJSON().action==='finalize'){received++;await held;}await handleRequest(route);
 });
 page.once('dialog',d=>d.accept());const button=dialog.getByRole('button',{name:'Complete attendance',exact:true});await button.click();
 await expect.poll(()=>received).toBe(1);await expect(button).toBeDisabled();
 await button.evaluate((element:HTMLButtonElement)=>element.click());expect(received).toBe(1);
 release();await expect(dialog.locator('.att-badge.finalized')).toHaveText('Attendance complete');
 expect(calls.filter(c=>c.action==='finalize')).toHaveLength(1);
});

test('automatic absence warnings cover denial and correction but leave legacy meetings unchanged',async({page})=>{
 const {data,calls}=await mock(page,'mentor',{configure(data){
  data.meetings[0].status='finalized';data.meetings[0].auto_absence_strikes_enabled=true;data.meetings[0].check_in_open=false;
  Object.assign(data.attendance[0],{physical_status:'absent',review_status:'pending',notice_at:'2026-09-09T15:00:00Z',notice_reason:'Synthetic request'});
 }});
 await page.goto('/#attendance/notices');const card=page.locator('.att-request-card').first();
 await expect(card).toContainText('Denying this request will assign 1 automatic Unexcused Absence attendance notice');
 await card.getByText('Attendance corrections & notices',{exact:true}).click();
 await card.getByRole('button',{name:'Review excuse / correct attendance',exact:true}).click();
 // These wrapping labels also contain the select's option text. Scope the
 // non-exact label match to this correction form, as in existing review tests.
 const reviewForm=card.locator('[data-review]');
 const excuseStatus=reviewForm.getByLabel('Excuse status');
 const physicalStatus=reviewForm.getByRole('combobox',{name:/^Attendance/});
 await expect(excuseStatus).toHaveValue('pending');
 await excuseStatus.selectOption('denied');await expect(excuseStatus).toHaveValue('denied');
 await expect(card).toContainText('Saving this correction will assign 1 automatic Unexcused Absence attendance notice');
 await physicalStatus.selectOption('late');await expect(physicalStatus).toHaveValue('late');
 await expect(card.getByText('Saving this correction will assign 1 automatic Unexcused Absence attendance notice.',{exact:true})).toHaveCount(0);
 data.strikes.push({id:'automatic-a1',attendance_id:'a1',meeting_id:'m1',student_id:student,category:'Unexcused Absence',quantity:1,source:'automatic_absence',explanation:'Synthetic absence',assigned_by:lead,assigned_at:'2026-09-10T19:01:00Z',rescinded_at:null,rescind_reason:null});
 await page.reload();await card.getByText('Attendance corrections & notices',{exact:true}).click();
 await card.getByRole('button',{name:'Review excuse / correct attendance',exact:true}).click();
 await excuseStatus.selectOption('excused');await expect(excuseStatus).toHaveValue('excused');
 await expect(card).toContainText('Saving this correction will rescind 1 automatic absence attendance notice');
 await expect(card).toContainText('Excusing this request will rescind 1 automatic absence attendance notice');
 data.meetings[0].auto_absence_strikes_enabled=false;await page.reload();
 await expect(card).toBeVisible();
 await card.getByText('Attendance corrections & notices',{exact:true}).click();
 await card.getByRole('button',{name:'Review excuse / correct attendance',exact:true}).click();
 await excuseStatus.selectOption('excused');await expect(excuseStatus).toHaveValue('excused');
 await expect(card.getByText(/will (assign|rescind).*automatic/)).toHaveCount(0);
 expect(calls).toEqual([]);expect(data.strikes[0].rescinded_at).toBeNull();
 await card.getByRole('button',{name:'Open meeting',exact:true}).click();
 await expect(page.getByRole('dialog').getByRole('region',{name:'Automatic attendance notice preview'})).toHaveCount(0);
});

test('automatic absence stale recipient change is rejected even when the count is unchanged',async({page})=>{
 const {data,calls}=await mock(page,'mentor',{configure(data){data.meetings[0].status='closed';data.meetings[0].check_in_open=false;}});
 await page.clock.setFixedTime(new Date('2026-09-10T19:01:00Z'));await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();const dialog=page.getByRole('dialog');
 const preview=dialog.getByRole('region',{name:'Automatic attendance notice preview'});
 await expect(preview).toContainText('assign 1 automatic attendance notice');
 data.attendance[0].review_status='excused';addAutomaticStrikeFixture(data,'replacement');
 page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();
 await expect(dialog.getByRole('alert')).toContainText('Automatic absence strike preview changed');
 expect(data.meetings[0].status).toBe('closed');expect(data.strikes).toEqual([]);
 expect(calls.at(-1).p.automatic_absence_strike_attendance_ids).toEqual(['a1']);
 await dialog.getByRole('button',{name:'Refresh attendance preview',exact:true}).click();
 await expect(preview).toContainText('assign 1 automatic attendance notice');
 await preview.getByText('Members receiving automatic attendance notices',{exact:true}).click();
 await expect(preview.getByRole('listitem')).toHaveText(['Synthetic replacement']);
 page.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Complete attendance',exact:true}).click();
 await expect(dialog.locator('.att-badge.finalized')).toHaveText('Attendance complete');
 expect(calls.at(-1).p.automatic_absence_strike_attendance_ids).toEqual(['attendance-replacement']);
});

const rosterBlair = "00000000-0000-0000-0000-000000000021";
const rosterCasey = "00000000-0000-0000-0000-000000000022";
const rosterAcknowledgment = "I reviewed who is required and will tell affected participants about the change.";
const scheduleAcknowledgment = "I reviewed the new schedule and will tell attendees about the change.";
function requiredRosterFixture(data: Data) {
  data.members.push(
    { student_id: rosterBlair, display_name: "Blair Participant", member_status: "registered", team_area: "Build" },
    { student_id: rosterCasey, display_name: "Casey New Participant", member_status: "prospective", team_area: "Business" },
  );
  data.snapshots.push({ ...data.snapshots[0], student_id: rosterBlair, required: false });
  data.attendance.push({ ...data.attendance[0], id: "a-blair", student_id: rosterBlair, review_status: "not_required", version: 4 });
}
async function openRequiredRosterEditor(page: Page) {
  await page.clock.setFixedTime(new Date("2026-09-10T16:00:00Z"));
  await page.goto("/#attendance/calendar");
  await page.getByRole("button", { name: /Preseason build/ }).click();
  await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
  return page.getByRole("form", { name: "Edit meeting" });
}
for (const width of [390, 1440]) {
  test(`required-roster combined date save preserves requests and other occurrences ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { data, calls } = await mock(page, "lead", { configure: data => {
      requiredRosterFixture(data);
      const requester = "00000000-0000-0000-0000-000000000023";
      data.members.push({ student_id: requester, display_name: "Dana Pending Request", member_status: "registered", team_area: "Build" });
      data.snapshots.push({ ...data.snapshots[0], student_id: requester, required: false });
      data.attendance.push({ ...data.attendance[0], id: "a-request", student_id: requester, review_status: "pending", notice_at: "2026-09-09T15:00:00Z", notice_type: "late", expected_at: "2026-09-10T17:30:00Z", notice_reason: "School appointment", version: 4 });
      data.meetings.push({ ...data.meetings[0], id: "other-occurrence", title: "Other build occurrence", starts_at: "2026-09-11T17:00:00Z", ends_at: "2026-09-11T19:00:00Z" });
      data.snapshots.push({ ...data.snapshots[0], meeting_id: "other-occurrence" });
      data.attendance.push({ ...data.attendance[0], id: "other-attendance", meeting_id: "other-occurrence" });
    } });
    const preserved = structuredClone(data.attendance), other = structuredClone(data.meetings[1]);
    const form = await openRequiredRosterEditor(page);
    const participants = form.getByRole("group", { name: "Required participants", exact: true });
    await expect(participants.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeChecked();
    await expect(participants.getByRole("checkbox", { name: "Blair Participant", exact: true })).not.toBeChecked();
    await participants.getByRole("checkbox", { name: "Alex Student", exact: true }).uncheck();
    await participants.getByRole("checkbox", { name: "Blair Participant", exact: true }).check();
    await participants.getByRole("checkbox", { name: "Casey New Participant", exact: true }).check();
    await form.getByLabel("Meeting title").fill("Rescheduled required build");
    await form.getByLabel("Meeting start", { exact: true }).fill("2026-09-11T23:00");
    await form.getByLabel("Meeting end", { exact: true }).fill("2026-09-12T02:00");
    const review = form.getByRole("region", { name: "Review meeting changes" });
    await expect(review).toContainText("Required participants: 1 → 2");
    await expect(review).toContainText("Added: 2. Removed: 1.");
    await expect(form.getByRole("button", { name: "Save meeting", exact: true })).toBeDisabled();
    await form.getByRole("checkbox", { name: scheduleAcknowledgment, exact: true }).check();
    await expect(form.getByRole("button", { name: "Save meeting", exact: true })).toBeDisabled();
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    await page.screenshot({ path: `test-results/attendance-required-roster-review-${width}.png`, fullPage: true });
    await form.getByRole("button", { name: "Save meeting", exact: true }).click();
    await expect(page.getByRole("dialog").getByText("Meeting saved. Only this meeting was changed.")).toBeVisible();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ p: {
      meeting_id: "m1", version: 1, title: "Rescheduled required build", meeting_type: "preseason",
      starts_at: "2026-09-11T23:00:00.000Z", ends_at: "2026-09-12T02:00:00.000Z",
      acknowledge_schedule_change: true, required_student_ids: [rosterBlair, rosterCasey],
      expected_required_student_ids: [student], acknowledge_roster_change: true,
    } });
    expect(data.meetings[0]).toMatchObject({ requirement: "selected", check_in_open: false, code_expires_at: null, version: 2 });
    expect(data.meetings[1]).toEqual(other);
    for (const attendance of preserved) expect(data.attendance.find(row => row.id === attendance.id)).toEqual(
      attendance.id === "a1" ? { ...attendance, review_status: "not_required", version: 2 } : attendance.id === "a-blair" ? { ...attendance, review_status: "none", version: 5 } : attendance);
    expect(data.attendance.find(row => row.id === "a-request")).toEqual(preserved.find(row => row.id === "a-request"));
    expect(data.snapshots.filter(row => row.meeting_id === "m1" && row.required).map(row => row.student_id).sort()).toEqual([rosterBlair, rosterCasey]);
    expect(data.snapshots.find(row => row.meeting_id === "other-occurrence")?.required).toBe(true);
    await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
    await expect(page.getByRole("checkbox", { name: "Alex Student", exact: true })).not.toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Blair Participant", exact: true })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Casey New Participant", exact: true })).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });

  test(`required-roster Clear all saves optional and All active restores selected ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { data, calls } = await mock(page, "lead", { configure: requiredRosterFixture });
    const attendance = structuredClone(data.attendance);
    let form = await openRequiredRosterEditor(page);
    await form.getByRole("button", { name: "Clear all", exact: true }).click();
    await expect(form.getByRole("region", { name: "Review meeting changes" })).toContainText("Required participants: 1 → 0");
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    await form.getByRole("button", { name: "Save meeting", exact: true }).click();
    await expect(page.getByRole("form", { name: "Edit meeting" })).toHaveCount(0);
    expect(data.meetings[0].requirement).toBe("optional");
    expect(calls[0].p).toMatchObject({ required_student_ids: [], expected_required_student_ids: [student], acknowledge_roster_change: true });
    expect(data.attendance).toEqual(attendance.map(row => row.id === "a1" ? { ...row, review_status: "not_required", version: 2 } : row));
    await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
    form = page.getByRole("form", { name: "Edit meeting" });
    await expect(form.getByRole("group", { name: "Required participants" }).getByRole("checkbox", { checked: true })).toHaveCount(0);
    await form.getByRole("button", { name: "All active", exact: true }).click();
    await expect(form.getByRole("region", { name: "Review meeting changes" })).toContainText("Required participants: 0 → 3");
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    // Changing the reviewed set invalidates acknowledgment; restoring it still
    // needs a new review instead of silently carrying approval across edits.
    await form.getByRole("checkbox", { name: "Casey New Participant", exact: true }).uncheck();
    await expect(form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true })).not.toBeChecked();
    await form.getByRole("checkbox", { name: "Casey New Participant", exact: true }).check();
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    await form.getByRole("button", { name: "Save meeting", exact: true }).click();
    await expect(page.getByRole("form", { name: "Edit meeting" })).toHaveCount(0);
    expect(data.meetings[0].requirement).toBe("selected");
    expect(calls[1].p).toMatchObject({ required_student_ids: [student, rosterBlair, rosterCasey], expected_required_student_ids: [], acknowledge_roster_change: true });
  });

  test(`required-roster cancellation and Escape discard selection without sending ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { calls } = await mock(page, "lead", { configure: requiredRosterFixture });
    const form = await openRequiredRosterEditor(page);
    await form.getByRole("button", { name: "All active", exact: true }).click();
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    await form.getByRole("button", { name: "Cancel", exact: true }).click();
    await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
    await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeChecked();
    await expect(form.getByRole("checkbox", { name: "Blair Participant", exact: true })).not.toBeChecked();
    await form.getByRole("button", { name: "Clear all", exact: true }).click();
    await page.getByRole("dialog").press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: /Preseason build/ }).click();
    await page.getByRole("button", { name: "Edit meeting", exact: true }).click();
    await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeChecked();
    await expect(form.getByRole("button", { name: "Save meeting", exact: true })).toBeDisabled();
    await form.getByRole("button", { name: "All active", exact: true }).click();
    await page.goto("/#attendance/history");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await openRequiredRosterEditor(page);
    await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeChecked();
    await expect(form.getByRole("checkbox", { name: "Blair Participant", exact: true })).not.toBeChecked();
    expect(calls).toEqual([]);
  });

  test(`required-roster stale set at unchanged meeting version preserves draft until refresh and reload ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { data, calls } = await mock(page, "lead", { configure: requiredRosterFixture });
    const form = await openRequiredRosterEditor(page);
    await form.getByRole("checkbox", { name: "Alex Student", exact: true }).uncheck();
    await form.getByRole("checkbox", { name: "Blair Participant", exact: true }).check();
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    data.snapshots.push({ ...data.snapshots[0], student_id: rosterCasey, required: true });
    const staleState = structuredClone(data);
    await form.getByRole("button", { name: "Save meeting", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("Required roster changed");
    expect(data).toEqual(staleState);
    await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).not.toBeChecked();
    await expect(form.getByRole("checkbox", { name: "Blair Participant", exact: true })).toBeChecked();
    await form.getByRole("button", { name: "Refresh meeting", exact: true }).click();
    await expect(form.getByText("The meeting or required roster changed since this draft was opened. Reload the latest meeting before making more changes.", { exact: true })).toBeVisible();
    await expect(form.getByRole("button", { name: "Save meeting", exact: true })).toBeDisabled();
    await expect(form.getByRole("checkbox", { name: "Blair Participant", exact: true })).toBeChecked();
    await form.getByRole("button", { name: "Reload latest meeting", exact: true }).click();
    await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeChecked();
    await expect(form.getByRole("checkbox", { name: "Blair Participant", exact: true })).not.toBeChecked();
    await expect(form.getByRole("checkbox", { name: "Casey New Participant", exact: true })).toBeChecked();
    await form.getByRole("checkbox", { name: "Blair Participant", exact: true }).check();
    await expect(form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true })).not.toBeChecked();
    await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
    await form.getByRole("button", { name: "Save meeting", exact: true }).click();
    await expect(page.getByRole("form", { name: "Edit meeting" })).toHaveCount(0);
    expect(calls).toHaveLength(2);
    expect(calls[1].p).toMatchObject({ version: 1, expected_required_student_ids: [student, rosterCasey], required_student_ids: [student, rosterBlair, rosterCasey] });
  });
}

test("required-roster reviewed, physical, strike, inactive and unlisted rows stay visible and locked", async ({ page }) => {
  const locked = [
    { id: "00000000-0000-0000-0000-000000000031", name: "Reviewed Participant", required: true, change: { review_status: "excused", reviewed_at: "2026-09-09T12:00:00Z", reviewed_by: lead } },
    { id: "00000000-0000-0000-0000-000000000032", name: "Checked In Participant", required: false, change: { physical_status: "present", checked_in_at: "2026-09-10T15:55:00Z" } },
    { id: "00000000-0000-0000-0000-000000000033", name: "Strike Participant", required: false, change: {} },
    { id: "00000000-0000-0000-0000-000000000034", name: "Inactive Participant", required: true, change: {} },
    { id: "00000000-0000-0000-0000-000000000035", name: "Unlisted Participant", required: true, change: {} },
    { id: "00000000-0000-0000-0000-000000000036", name: "Review Actor Participant", required: true, change: { reviewed_by: lead } },
    { id: "00000000-0000-0000-0000-000000000037", name: "Pending Request Participant", required: true, change: { review_status: "pending", notice_at: "2026-09-09T15:00:00Z", notice_type: "late" as const, expected_at: "2026-09-10T17:30:00Z", notice_reason: "Synthetic request" } },
  ];
  const { data, calls } = await mock(page, "lead", { configure: data => {
    requiredRosterFixture(data);
    for (const row of locked) {
      if (row.name !== "Unlisted Participant") data.members.push({ student_id: row.id, display_name: row.name, member_status: row.name === "Inactive Participant" ? "inactive" : "registered", team_area: "Build" });
      data.snapshots.push({ ...data.snapshots[0], student_id: row.id, required: row.required });
      data.attendance.push({ ...data.attendance[0], id: `a-${row.id}`, student_id: row.id, ...row.change });
    }
    data.policy = { user_id: lead, can_review: false, can_read_team: true, can_manage_meetings: true, strike_year_start: null, warnings: [], people: [{ id: locked[4].id, name: locked[4].name, role: "student", positions: [] }] };
    data.strikes.push({ id: "historical-strike", meeting_id: "m1", student_id: locked[2].id, attendance_id: `a-${locked[2].id}`, category: "Other", quantity: 1, explanation: "Synthetic rescinded strike", assigned_by: lead, assigned_at: "2026-09-09T10:00:00Z", rescinded_at: "2026-09-09T11:00:00Z", rescind_reason: "Corrected" });
  } });
  const protectedRows = structuredClone({ attendance: data.attendance, strikes: data.strikes, snapshots: data.snapshots.filter(row => locked.some(person => person.id === row.student_id)) });
  const form = await openRequiredRosterEditor(page);
  for (const row of locked) {
    const check = form.getByRole("checkbox", { name: row.name, exact: true });
    await expect(check).toBeVisible(); await expect(check).toBeDisabled();
    if (row.required) await expect(check).toBeChecked(); else await expect(check).not.toBeChecked();
  }
  await expect(form.getByRole("checkbox", { name: "Blair Participant", exact: true })).toBeEnabled();
  await expect(form.getByLabel("Meeting start", { exact: true })).toBeDisabled();
  await form.getByRole("button", { name: "All active", exact: true }).click();
  for (const row of locked) {
    if (row.required) await expect(form.getByRole("checkbox", { name: row.name, exact: true })).toBeChecked();
    else await expect(form.getByRole("checkbox", { name: row.name, exact: true })).not.toBeChecked();
  }
  await form.getByRole("button", { name: "Clear all", exact: true }).click();
  const remaining = locked.filter(row => row.required).map(row => row.id).sort();
  await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
  await form.getByRole("button", { name: "Save meeting", exact: true }).click();
  await expect(page.getByRole("form", { name: "Edit meeting" })).toHaveCount(0);
  expect(calls[0].p.required_student_ids).toEqual(remaining);
  expect(data.meetings[0].requirement).toBe("selected");
  expect(data.attendance).toEqual(protectedRows.attendance.map(row => row.id === "a1" ? { ...row, review_status: "not_required", version: 2 } : row)); expect(data.strikes).toEqual(protectedRows.strikes);
  expect(data.snapshots.filter(row => locked.some(person => person.id === row.student_id))).toEqual(protectedRows.snapshots);
});

test("strict meeting-edit fixture rejects unsafe roster writes atomically and accepts an exact retry", () => {
  const data = fixture(); requiredRosterFixture(data);
  const m = data.meetings[0], now = Date.parse("2026-09-10T16:00:00Z");
  const draft = { meeting_id: m.id, version: m.version, title: m.title, meeting_type: m.meeting_type, starts_at: m.starts_at, ends_at: m.ends_at, required_student_ids: [rosterBlair], expected_required_student_ids: [student], acknowledge_roster_change: true };
  const before = structuredClone(data);
  for (const patch of [
    { requirement: "active" }, { selected_students: [rosterBlair] }, { acknowledge_roster_change: false },
    { expected_required_student_ids: [] }, { required_student_ids: [rosterBlair, rosterBlair] }, { required_student_ids: ["unlisted"] },
  ]) {
    expect(editMeetingFixture(data, { ...draft, ...patch }, true, now)).toHaveProperty("error");
    expect(data).toEqual(before);
  }
  expect(editMeetingFixture(data, draft, false, now)).toHaveProperty("error");
  expect(editMeetingFixture(data, draft, true, Date.parse(m.starts_at))).toHaveProperty("error");
  expect(data).toEqual(before);
  expect(editMeetingFixture(data, draft, true, now)).toEqual({ id: "m1", version: 2, changed: true });
  const saved = structuredClone(data);
  expect(editMeetingFixture(data, draft, true, now)).toEqual({ id: "m1", version: 2, changed: false });
  expect(data).toEqual(saved);
});

for (const evidence of ["request", "check-in", "strike"] as const) test(`required-roster refresh locks a changed ${evidence} participant without version or roster changes`, async ({ page }) => {
  const { data, calls } = await mock(page, "lead", { configure: requiredRosterFixture });
  const form = await openRequiredRosterEditor(page);
  await form.getByRole("checkbox", { name: "Alex Student", exact: true }).uncheck();
  await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
  if (evidence === "request") Object.assign(data.attendance[0], { review_status: "pending", notice_at: "2026-09-10T15:59:00Z", notice_reason: "New request" });
  if (evidence === "check-in") Object.assign(data.attendance[0], { physical_status: "present", checked_in_at: "2026-09-10T15:59:00Z" });
  if (evidence === "strike") data.strikes.push({ id: "new-strike", meeting_id: "m1", student_id: student, attendance_id: "a1", category: "Other", quantity: 1, explanation: "Synthetic lock", assigned_by: lead, assigned_at: "2026-09-10T15:59:00Z", rescinded_at: null, rescind_reason: null });
  await form.getByRole("button", { name: "Refresh meeting", exact: true }).click();
  await expect(form.getByRole("alert")).toContainText("A participant in this draft is now locked");
  await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).not.toBeChecked();
  await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeDisabled();
  await expect(form.getByRole("button", { name: "Save meeting", exact: true })).toBeDisabled();
  await form.getByRole("button", { name: "Reload latest meeting", exact: true }).click();
  await expect(form.getByRole("checkbox", { name: "Alex Student", exact: true })).toBeChecked();
  await form.getByRole("checkbox", { name: "Blair Participant", exact: true }).check();
  await form.getByRole("checkbox", { name: rosterAcknowledgment, exact: true }).check();
  await form.getByRole("button", { name: "Save meeting", exact: true }).click();
  await expect(page.getByRole("form", { name: "Edit meeting" })).toHaveCount(0);
  expect(calls).toHaveLength(1);
  expect(calls[0].p).toMatchObject({ version: 1, required_student_ids: [student, rosterBlair], expected_required_student_ids: [student] });
});

for(const width of [390,1440])test(`checkout grace after attendance completion ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data,calls}=await mock(page);
 data.attendance[0].checked_in_at='2026-09-10T17:00:00Z';data.attendance[0].physical_status='late';
 data.meetings[0].status='finalized';data.meetings[0].check_in_open=false;
 await page.clock.setFixedTime(new Date('2026-09-10T19:05:00Z'));await page.goto('/#attendance/calendar');
 const current=page.getByRole('region',{name:'Your current attendance'});
 await expect(current.getByRole('button',{name:'Check out',exact:true})).toBeVisible();
 await expect(current).toContainText('including after attendance is completed');
 await current.getByRole('button',{name:'Check out',exact:true}).click();await current.getByRole('button',{name:'Cancel check-out',exact:true}).click();expect(calls).toHaveLength(0);
 await current.getByRole('button',{name:'Check out',exact:true}).click();await current.getByRole('button',{name:'Confirm check-out',exact:true}).click();
 await expect(current).toContainText('Duration: 2h 5m');await expect(current).toContainText('Checked out');
 expect(data.attendance[0].physical_status).toBe('late');expect(data.strikes).toHaveLength(0);
 await expect(current.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);
 await page.reload();await expect(page.getByRole('button',{name:'Check out',exact:true})).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:`test-results/checkout-grace-${width}.png`});
});
test('completion warning identifies outstanding departures and cancel makes no change',async({page})=>{
 const {data,calls}=await mock(page,'mentor');data.attendance[0].checked_in_at='2026-09-10T17:00:00Z';data.attendance[0].physical_status='present';data.meetings[0].status='closed';
 await page.clock.setFixedTime(new Date('2026-09-10T19:05:00Z'));await page.goto('/#attendance/calendar');await page.getByRole('button',{name:/Preseason build/}).click();
 page.once('dialog',async d=>{expect(d.message()).toContain('1 checked-in member has no recorded departure');expect(d.message()).toContain('30 minutes');await d.dismiss();});
 await page.getByRole('button',{name:'Complete attendance',exact:true}).click();expect(calls).toHaveLength(0);expect(data.meetings[0].status).toBe('closed');
});

for(const width of [390,1440])test(`STEM outreach annual hours and optional calendar ${width}`,async({page})=>{
 await page.setViewportSize({width,height:900});const {data}=await mock(page);
 data.meetings[0].meeting_type='stem_outreach';data.meetings[0].requirement='optional';data.snapshots[0].required=false;data.attendance[0].review_status='not_required';
 await page.goto('/#attendance/stem-outreach');await expect(page.getByRole('heading',{name:'STEM outreach hours',exact:true})).toBeVisible();
 await expect(page.getByText('2.50 hours',{exact:true})).toBeVisible();await expect(page.getByText('7.50 hours remaining',{exact:true})).toBeVisible();await expect(page.getByText(/Previous years’ records are kept/)).toBeVisible();
 await expect(page.getByText('Configure lettering hours target')).toHaveCount(0);
 await expect(page.getByText(/No hours credited for those entries/)).toBeVisible();
 await page.getByLabel('Outreach year',{exact:true}).selectOption('2025');await expect(page.getByText(/2025-05-01 through 2026-04-30/)).toBeVisible();
 await page.screenshot({path:`test-results/attendance-edit-stem-outreach-${width}.png`});
 await page.getByRole('link',{name:'Calendar',exact:true}).click();await page.getByRole('button',{name:/Preseason build/}).click();
 await expect(page.getByRole('dialog')).toContainText('You are not required at this meeting');
 await expect(page.getByText('Assign attendance notice',{exact:true})).toHaveCount(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('outreach event preset creates an optional event',async({page})=>{
 const {calls}=await mock(page,'mentor');await page.goto('/#attendance/calendar');await page.getByRole('button',{name:'New meeting',exact:true}).click();
 await page.getByRole('button',{name:'STEM Outreach',exact:true}).click();await expect(page.getByLabel('Required attendance',{exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Create meeting',exact:true}).click();await expect.poll(()=>calls.some(c=>c.action==='create')).toBe(true);const c=calls.find(c=>c.action==='create');expect(c.p.meeting_type).toBe('stem_outreach');expect(c.p.requirement).toBe('optional');
});

for (const width of [390, 1440]) test(`proposed attendance policy terminology and counting caveat ${width}`, async ({page}) => {
 await page.setViewportSize({width,height:900});
 const {calls}=await mock(page,'student');
 await page.goto('/#attendance');
 await page.getByText('Attendance Policy · v1.0 (Proposed)',{exact:true}).click();
 const policy=page.locator('.att-policy-help');
 await expect(policy).toContainText('Fifth notice: team leadership reviews continued participation.');
 await expect(policy).toContainText('This review may result in removal from the program.');
 await expect(policy).toContainText('midnight Mountain Time for the FRC 2027 kickoff');
 await expect(policy).toContainText('January 9, 2027');
 await expect(policy).toContainText('Slack does not replace a website request');
 await expect(page.locator('.att-tabs').getByRole('link',{name:'Attendance Notices',exact:true})).toHaveAttribute('href','#attendance/strikes');
 expect(calls).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await page.screenshot({path:`test-results/attendance-policy-${width}.png`,fullPage:true});
});

test('roster refresh blocks a stale member draft until latest values are loaded', async ({page}) => {
 const {data,calls}=await mock(page,'mentor');
 await page.goto('/#attendance/roster');
 await page.locator('.att-record > summary').filter({hasText:'Alex Student'}).click();
 const form=page.locator('.att-member');
 await form.getByLabel('Team area').fill('Local draft area');
 // Another authorized editor changes enrollment while this form is open.
 data.members[0].member_status='prospective';data.members[0].team_area='Remote area';
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(form.getByRole('alert')).toContainText('Member details changed');
 await expect(form.getByLabel('Team area')).toHaveValue('Local draft area');
 await expect(form.getByRole('button',{name:'Save member',exact:true})).toBeDisabled();
 expect(calls).toHaveLength(0);
 await form.getByRole('button',{name:'Reload latest member',exact:true}).click();
 await expect(form.getByLabel('Member status')).toHaveValue('prospective');
 await expect(form.getByLabel('Team area')).toHaveValue('Remote area');
 await expect(form.getByRole('alert')).toHaveCount(0);
});

test('member save preserves a rejected draft, prevents duplicate writes, and survives failed refresh', async ({page}) => {
 const {data}=await mock(page,'mentor');
 let attempts=0, writes=0;
 let release!:()=>void;
 const response=new Promise<void>(resolve=>{release=resolve;});
 await page.route('**/rpc/team_attendance_manage',async route=>{
  const body=route.request().postDataJSON();expect(body.action).toBe('member');attempts++;
  if(attempts===1)return route.fulfill({status:503,json:{message:'Synthetic save unavailable'}});
  expect(body.p).toEqual({student_id:student,member_status:'prospective',team_area:'New area'});
  writes++;Object.assign(data.members[0],body.p);
  await response;await route.fulfill({json:{}});
 });
 await page.goto('/#attendance/roster');
 await page.locator('.att-record > summary').filter({hasText:'Alex Student'}).click();
 const form=page.locator('.att-member');
 await form.getByLabel('Member status').selectOption('prospective');
 await form.getByLabel('Team area').fill('New area');
 await form.getByRole('button',{name:'Save member',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Synthetic save unavailable');
 await expect(form.getByLabel('Team area')).toHaveValue('New area');
 await page.route('**/rpc/team_attendance_sync_my_rosters',r=>r.fulfill({status:503,json:{message:'Synthetic refresh unavailable'}}),{times:1});
 await form.getByRole('button',{name:'Save member',exact:true}).click();
 await expect.poll(()=>writes).toBe(1);
 await expect(form.getByRole('button',{name:'Save member',exact:true})).toBeDisabled();
 // Even a repeated programmatic form submission must not duplicate the in-flight save.
 await form.evaluate(el=>(el as HTMLFormElement).requestSubmit());
 release();
 await expect(page.getByRole('alert')).toContainText('Synthetic refresh unavailable');
 await expect(form.getByRole('status')).toContainText('Member saved');
 await expect(form.getByRole('button',{name:'Save member',exact:true})).toBeDisabled();
 expect(attempts).toBe(2);expect(writes).toBe(1);
 await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(form.getByRole('status')).toHaveCount(0);
 await expect(form.getByLabel('Member status')).toHaveValue('prospective');
 await expect(form.getByLabel('Team area')).toHaveValue('New area');
 await expect(form.getByRole('button',{name:'Save member',exact:true})).toBeDisabled();
 expect(writes).toBe(1);
});

function seedAttendanceData(data: Data) {
  const baseMeeting = data.meetings[0], baseRow = data.attendance[0], baseRoster = data.snapshots[0];
  data.meetings = [];
  data.attendance = [];
  data.snapshots = [];
  const add = (id: string, status: string, required: boolean, physical: string, review: string, checkedIn = false, checkedOut = false) => {
    data.meetings.push({ ...baseMeeting, id, title: "Synthetic " + id, status, starts_at: "2026-09-10T00:00:00Z", ends_at: "2026-09-10T03:00:00Z" });
    data.snapshots.push({ ...baseRoster, meeting_id: id, required });
    if (physical) data.attendance.push({ ...baseRow, id, meeting_id: id, physical_status: physical, review_status: review,
      checked_in_at: checkedIn ? "2026-09-10T00:15:00Z" : null,
      left_at: checkedOut ? "2026-09-10T03:15:00Z" : null,
      notice_reason: "Synthetic private request narrative", review_reason: "Synthetic private review narrative" });
  };
  add("completed", "finalized", true, "late", "none", true, true);
  add("absent", "finalized", true, "absent", "denied");
  add("excused", "finalized", true, "absent", "excused");
  add("pending", "finalized", true, "absent", "pending");
  add("optional", "finalized", false, "present", "not_required", true, true);
  add("unfinished", "closed", true, "present", "none", true);
  add("missing", "finalized", true, "", "none");
  add("unresolved", "finalized", true, "pending", "none");
  add("outreach", "finalized", true, "present", "none", true, true);
  data.meetings.find(m => m.id === "outreach")!.meeting_type = "stem_outreach";
  data.strikes = [null, "2026-09-11T00:00:00Z"].map((rescinded_at, n) => ({
    id: "s" + n, attendance_id: "absent", meeting_id: "absent", student_id: student,
    category: "absence", quantity: n + 1, explanation: "Synthetic private notice narrative",
    assigned_by: lead, assigned_at: "2026-09-10T17:00:00Z", rescinded_at, rescind_reason: "",
  }));
}

test("attendance data counts only finalized resolved required records and real checkout pairs", () => {
  const data = fixture();
  seedAttendanceData(data);
  const out = buildAttendanceData(data, { from: "2026-09-09", to: "2026-09-09", meetingType: "all" }, Date.parse("2026-09-10T17:10:00Z"));
  expect(mountainDate("2026-09-10T00:00:00Z")).toBe("2026-09-09");
  expect(mountainDate("2027-03-14T06:59:00Z")).toBe("2027-03-13");
  expect(mountainDate("2027-03-15T06:00:00Z")).toBe("2027-03-15");
  expect(rate(out.overall)).toBe(50);
  expect(out.overall).toEqual({ attended: 1, absent: 1, excused: 1, optionalVisits: 1, late: 1, early: 0,
    minutes: 360, requests: 1, missingCheckout: 1, incomplete: 2, activeNotices: 1, rescindedNotices: 2 });
  expect(out.unfinished).toBe(1);
  expect(out.finalized).toBe(7);
  expect(out.weekly[0].week).toBe("2026-09-07");
  expect(out.members[0].totals).toEqual(out.overall);
  expect(out.members[0].details.find(r => r.meeting.id === "missing")?.outcome).toBe("Missing record");
  expect(buildAttendanceData(data,{from:"",to:"",meetingType:"stem_outreach"},0).meetings).toHaveLength(1);
  expect(buildAttendanceData(data,{from:"2026-09-10",to:"",meetingType:"all"},0).meetings).toHaveLength(0);
  expect(buildAttendanceData(data,{from:"",to:"",meetingType:"all"},Date.parse("2026-09-10T03:29:59Z")).overall.missingCheckout).toBe(0);
});

test("attendance timing uses actual opening and checkout, and keeps visits separate from distinct students", () => {
  const data = fixture();
  seedAttendanceData(data);
  data.policy = { user_id: lead, can_read_team: true, can_review: false, can_manage_meetings: false, strike_year_start: null,
    people: [{ id: student, name: "Synthetic student", role: "project_lead", positions: [] },
      { id: lead, name: "Synthetic mentor", role: "mentor", positions: [] }], warnings: [] };
  const completed = data.attendance.find(a => a.meeting_id === "completed")!;
  const optional = data.attendance.find(a => a.meeting_id === "optional")!;
  const outreach = data.attendance.find(a => a.meeting_id === "outreach")!;
  Object.assign(completed, { checked_in_at: "2026-09-10T00:15:00Z", left_at: "2026-09-10T02:59:00Z", physical_status: "left_early" });
  Object.assign(optional, { checked_in_at: "2026-09-10T00:15:00Z", left_at: "2026-09-10T03:00:00Z" });
  Object.assign(outreach, { checked_in_at: "2026-09-10T00:05:00Z", left_at: null });
  data.attendance.push({ ...completed, id: "mentor-timing", student_id: lead });
  const t = buildAttendanceTiming(data, data.meetings, [
    { meeting_id: "completed", performed_at: "2026-09-10T00:20:00Z" },
    { meeting_id: "completed", performed_at: "2026-09-10T00:00:00Z" },
    { meeting_id: "optional", performed_at: "2026-09-10T00:00:00Z" },
  ]);
  expect(t.overall).toEqual({ late: 2, early: 1, checkIns: 3, comparable: 2, checkouts: 2 });
  expect(t.lateStudents).toBe(1);
  expect(t.earlyStudents).toBe(1);
  expect(t.byMeeting.get("completed")).toEqual({ late: 1, early: 1, checkIns: 1, comparable: 1, checkouts: 1 });
  expect(t.byMeeting.get("outreach")?.comparable).toBe(0);
  expect(t.byMeeting.has("unfinished")).toBe(false);
  expect(buildAttendanceTiming(data, [data.meetings.find(m => m.id === "outreach")!], []).overall)
    .toEqual({ late: 0, early: 0, checkIns: 1, comparable: 0, checkouts: 0 });
});

test("attendance data requires an active eligible role and same-user server permission", () => {
  const data = fixture(), profile = { id: lead, display_name: "Test", role: "mentor", active: true };
  expect(canSeeAttendanceData(profile,data)).toBe(false);
  data.policy = { user_id:lead,can_read_team:true,can_review:false,can_manage_meetings:false,strike_year_start:null,people:[],warnings:[] };
  for(const role of ["mentor", "admin_lead", "admin"]) expect(canSeeAttendanceData({...profile,role},data)).toBe(true);
  for(const role of ["student", "project_lead", "lead"]) expect(canSeeAttendanceData({...profile,role},data)).toBe(false);
  expect(canSeeAttendanceData({...profile,active:false},data)).toBe(false);
  expect(canSeeAttendanceData({...profile,id:student},data)).toBe(false);
  data.policy.can_read_team = false;
  expect(canSeeAttendanceData(profile,data)).toBe(false);
});

for (const [role, width] of [["mentor", 1200], ["admin_lead", 390]] as const) {
  test(`attendance data is read-only and usable for ${role} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    const { calls } = await mock(page, role, { configure: data => {
      seedAttendanceData(data);
      // Give adjacent meetings distinct start times on the same Mountain date.
      data.meetings.find(m => m.id === "completed")!.starts_at = "2026-09-10T01:00:00Z";
      data.meetings.find(m => m.id === "absent")!.starts_at = "2026-09-10T00:30:00Z";
      Object.assign(data.attendance.find(a => a.meeting_id === "completed")!, {
        checked_in_at: "2026-09-10T01:15:00Z", left_at: "2026-09-10T02:45:00Z", physical_status: "left_early",
      });
      data.policy = { user_id: lead, can_read_team: true, can_review: false, can_manage_meetings: true,
        strike_year_start: null, people: [{ id: student, name: "Alex Student", role: "student", positions: [] }], warnings: [] };
      data.history = [{ id: 1, meeting_id: "completed", student_id: null, entity: "team_meetings",
        action: "UPDATE", performed_by: lead, performed_at: "2026-09-10T01:00:00Z",
        before_data: { check_in_open: false }, after_data: { check_in_open: true } }];
    } });
    await page.goto("/#attendance/data");
    await expect(page.getByRole("heading", { name: "Attendance data", exact: true })).toBeVisible();
    await page.getByRole("button",{name:"Compare kickoff",exact:true}).click();
    await expect(page.getByRole("table",{name:"Rates since kickoff"})).toBeVisible();
    await expect(page.getByText("2027 results will appear as attendance is finalized.")).toBeVisible();
    await page.getByRole("combobox",{name:"Weeks after kickoff"}).selectOption("1");
    await expect(page.getByText("Jan 10, 2026 to Jan 16, 2026",{exact:false})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByRole("button",{name:"Overview",exact:true}).click();

    const chart = page.locator("figure").filter({ has: page.getByRole("heading", { name: "Required attendance by week" }) });
    await expect(chart).toContainText("50%");
    await expect(chart).toContainText("1 of 2");
    await expect(chart).toContainText("Team meetings (excludes outreach)");
    const breakdown=page.getByRole("group",{name:"Breakdown"});
    expect((await breakdown.getByRole("button",{name:"Overview",exact:true}).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if(width===390){
      await page.setViewportSize({width:320,height:860});
      expect(await page.evaluate(()=> document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator(".att-data-metrics > .att-panel").evaluateAll(items=>items.every(tile=>tile.scrollWidth<=tile.clientWidth))).toBe(true);
      await page.setViewportSize({width,height:860});
    }
    const timing = page.getByRole("region", { name: "Arrival and departure timing" });
    await expect(timing.getByText("1 late", { exact: true })).toBeVisible();
    await expect(timing.getByText("1 early", { exact: true })).toBeVisible();
    await expect(timing.getByText("1 of 2 recorded check-ins could be compared", { exact: false })).toBeVisible();
    await page.getByLabel("From (Mountain)", { exact: true }).fill("2026-09-10");
    await expect(chart).toHaveCount(0);
    await expect(page.getByText("No records match these filters.")).toBeVisible();
    await page.getByRole("button", { name: "Last 7 days", exact: true }).click();
    await expect(chart).toContainText("50%");
    await page.getByLabel("Meeting type", { exact: true }).selectOption("stem_outreach");
    await expect(chart).toContainText("STEM outreach");
    await expect(chart).toContainText("100%");
    await expect(timing.getByText("— late", { exact: true })).toBeVisible();
    await expect(timing.getByText("0 early", { exact: true })).toBeVisible();
    await page.getByLabel("Meeting type", { exact: true }).selectOption("all");
    await page.getByText("Weekly data table", { exact: true }).click();
    await expect(page.getByRole("table", { name: "Weekly attendance trend" })).toContainText("50%");
    await page.getByRole("button", { name: "By member", exact: true }).click();
    await page.getByRole("searchbox", { name: "Find a member" }).fill("Alex");
    await page.getByRole("button", { name: "Alex Student", exact: true }).click();
    const detail = page.getByRole("table", { name: "Member meeting detail" });
    await expect(detail.getByRole("row").filter({ hasText: "Synthetic optional" })).toContainText("Optional");
    await expect(detail.getByRole("row").filter({ hasText: "Synthetic missing" })).toContainText("Missing record");
    await expect(page.getByText(/Synthetic private .* narrative/i)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.getByLabel("Meeting type", { exact: true }).selectOption("stem_outreach");
    await expect(page.getByRole("table", { name: "Attendance by member" })).toContainText("100%");
    await page.getByRole("button", { name: "By meeting", exact: true }).click();
    await expect(page.getByRole("table", { name: "Attendance by meeting" })).toContainText("Synthetic outreach");
    const find = page.getByRole("searchbox", { name: "Find a meeting" });
    const picker = page.getByRole("combobox", { name: "Select a meeting" });
    await find.fill("not-a-meeting");
    await expect(page.getByText("No matching meetings.", { exact: false })).toBeVisible();
    await find.fill("2026-09-09 outreach");
    await expect(picker.locator("option")).toHaveCount(2);
    await picker.selectOption("outreach");
    const summary = page.getByRole("region", { name: "Selected meeting summary" });
    await expect(summary).toContainText("100%");
    await expect(summary).toContainText("1 attended");
    await expect(summary.getByRole("button", { name: "Open meeting record" })).toBeVisible();
    await expect(summary.getByRole("button", { name: "Older meeting" })).toBeDisabled();
    await page.getByRole("button", { name: "Compare all matches" }).click();
    await page.getByLabel("Meeting type", { exact: true }).selectOption("all");
    await find.fill("");
    await page.getByRole("button", { name: "Synthetic completed", exact: true }).click();
    await expect(summary.getByRole("heading", { name: "Synthetic completed" })).toBeFocused();
    await expect(summary.getByText("Late (15+ min after opening)", { exact: true }).locator("..")).toContainText("1");
    await expect(summary.getByText("Early (before scheduled end)", { exact: true }).locator("..")).toContainText("1");
    await summary.getByRole("button", { name: "Older meeting" }).click();
    await expect(summary.getByRole("heading", { name: "Synthetic absent" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(calls).toEqual([]);
  });
}
for (const role of ["student", "project_lead", "lead"]) {
  test(`attendance data direct route remains hidden for ${role}`, async ({ page }) => {
    await mock(page, role, { configure: seedAttendanceData });
    await page.goto("/#attendance/data");
    await expect(page.getByRole("navigation", { name: "Attendance views" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Attendance data", exact: true })).toHaveCount(0);
    await expect(page.getByRole("table", { name: "Weekly attendance trend" })).toHaveCount(0);
  });
}

test("a student can check in and out on a Not required makeup day", async ({page}) => {
  const {data,calls}=await mock(page,"student",{configure:data=>{
    data.meetings[0].meeting_type="other";
    data.meetings[0].requirement="optional";
    data.attendance[0].review_status="not_required";
    data.snapshots[0].required=false;
  }});
  await page.goto("/#attendance/calendar");
  await page.getByRole("button",{name:/Preseason build/}).click();
  const d=page.getByRole("dialog");
  await expect(d.getByText("You are not required at this meeting",{exact:true})).toBeVisible();
  await d.getByLabel("6-digit meeting code").fill("123456");
  await d.getByRole("button",{name:"Check in",exact:true}).click();
  await expect(d.getByText("Check-in recorded",{exact:true})).toBeVisible();
  await d.getByRole("button",{name:"Check out",exact:true}).click();
  await d.getByRole("button",{name:"Confirm check-out",exact:true}).click();
  await expect(d.getByText("Checked out",{exact:true})).toBeVisible();
  expect(calls).toEqual([{meeting_id:"m1",code:"123456"},{meeting_id:"m1"}]);
  expect(data.snapshots[0].required).toBe(false);
  expect(data.attendance[0].review_status).toBe("not_required");
  expect(data.strikes).toHaveLength(0);
});

test('shift-managed meeting shows approved-shift roster and only permits title editing', async ({page}) => {
  const {data,calls}=await mock(page,'lead',{configure:data=>{
    Object.assign(data.meetings[0],{title:'Build season meeting',meeting_type:'other',requirement:'optional',status:'draft',check_in_open:false});
    data.snapshots[0].required=false;
    data.attendance[0].review_status='not_required';
  }});
  await page.route('**/rpc/team_attendance_season_plan_sessions',r=>r.fulfill({json:[{id:'m1',phase:'build'}]}));
  await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));
  await page.goto('/#attendance/calendar');
  await page.getByRole('button',{name:/Build season meeting/}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText('Shift-managed · Build season')).toBeVisible();
  await expect(dialog.getByText(/No students are currently required/)).toBeVisible();
  await dialog.getByRole('button',{name:'Edit meeting',exact:true}).click();
  const form=dialog.getByRole('form',{name:'Edit meeting'});
  await expect(form.getByLabel('Meeting type')).toBeDisabled();
  await expect(form.getByLabel('Meeting start')).toBeDisabled();
  await expect(form.getByLabel('Meeting end')).toBeDisabled();
  await expect(form.getByRole('button',{name:'All active'})).toHaveCount(0);
  await expect(form.getByRole('link',{name:'Manage shift schedules →'})).toHaveAttribute('href','#attendance/shift-schedule');
  await form.getByLabel('Meeting title').fill('Updated build meeting');
  await form.getByRole('button',{name:'Save meeting'}).click();
  await expect(form).toHaveCount(0);
  expect(calls.at(-1).p).not.toHaveProperty('required_student_ids');
  expect(data.snapshots[0].required).toBe(false);
});

test('student on an optional day can see the meeting and check in', async ({page}) => {
  const {data,calls}=await mock(page,'student',{configure:data=>{
    Object.assign(data.meetings[0],{title:'Build season meeting',meeting_type:'other',requirement:'optional'});
    data.snapshots[0].required=false;
    data.attendance[0].review_status='not_required';
  }});
  await page.goto('/#attendance/calendar');
  await page.getByRole('button',{name:/Build season meeting/}).click();
  const dialog=page.getByRole('dialog');
  await expect(dialog.getByText('You are not required at this meeting')).toBeVisible();
  await dialog.getByLabel('6-digit meeting code').fill('123456');
  await dialog.getByRole('button',{name:'Check in',exact:true}).click();
  await expect(dialog.getByRole('status')).toHaveText('Check-in recorded');
  expect(calls).toContainEqual({meeting_id:'m1',code:'123456'});
  expect(data.snapshots[0].required).toBe(false);
  expect(data.attendance[0].review_status).toBe('not_required');
});

for (const scenario of [{name:'ordinary optional meeting',phase:null,editable:true},{name:'unverified meeting phase',phase:undefined,editable:false}]) {
  test(`${scenario.name}: edits reflect verified schedule status`,async({page})=>{
    await mock(page,'lead',{configure:data=>{
      Object.assign(data.meetings[0],{title:'Optional build meeting',meeting_type:'other',requirement:'optional',status:'draft',check_in_open:false});
      data.snapshots[0].required=false;
      data.attendance[0].review_status='not_required';
    }});
    await page.route('**/rpc/team_attendance_season_plan_sessions',r=>r.fulfill(scenario.phase===undefined?{status:503,json:{message:'Synthetic service unavailable'}}:{json:[{id:'m1',phase:scenario.phase}]}));
    await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));
    await page.goto('/#attendance/calendar');
    await page.getByRole('button',{name:/Optional build meeting/}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByRole('button',{name:'Edit meeting',exact:true}).click();
    const form=dialog.getByRole('form',{name:'Edit meeting'});
    if(scenario.editable){
      await expect(form.getByRole('button',{name:'All active'})).toBeEnabled();
      await expect(form.getByLabel('Meeting start')).toBeEnabled();
    }else{
      await expect(form.getByText(/Shift management status unavailable/)).toBeVisible();
      await expect(form.getByLabel('Meeting start')).toBeDisabled();
      await expect(form.getByRole('button',{name:'All active'})).toHaveCount(0);
    }
  });
}

test("family publication is loaded only on demand and uses explicit public labels",async({page})=>{
 await mock(page,'lead');
 await page.clock.setFixedTime(new Date('2026-09-10T16:00:00Z'));
 const reads:unknown[]=[];const writes:unknown[]=[];
 await page.route('**/rest/v1/rpc/families_meeting_publication',async route=>{
  const body=route.request().postDataJSON();
  if(body.apply_change){writes.push(body);return route.fulfill({json:{published:!!body.new_label,label:body.new_label}});}
  reads.push(body);return route.fulfill({json:{published:false,label:null}});
 });
 await page.goto('/#attendance/calendar');
 await page.getByRole('button',{name:/Preseason build/}).click();
 const dialog=page.getByRole('dialog',{name:'Meeting details'});
 await expect(dialog.getByText('Family calendar',{exact:true})).toBeVisible();
 expect(reads).toHaveLength(0);
 await dialog.getByText('Family calendar',{exact:true}).click();
 const label=dialog.getByLabel('Public calendar label');
 await expect(label).toHaveValue('');
 expect(reads).toEqual([{mid:'m1'}]);
 await expect(dialog.getByRole('button',{name:'Save family visibility'})).toBeDisabled();
 await label.selectOption('Team meeting');
 expect(writes).toHaveLength(0);
 await dialog.getByRole('button',{name:'Save family visibility'}).click();
 await expect(dialog.getByText('Family calendar · Published',{exact:true})).toBeVisible();
 expect(writes).toEqual([{mid:'m1',new_label:'Team meeting',apply_change:true}]);
});
