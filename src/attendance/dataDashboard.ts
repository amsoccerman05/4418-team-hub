import type { Attendance, Data, Meeting, Profile, Snapshot } from "./service";

export const canSeeAttendanceData = (profile: Profile, data: Data) =>
  profile.active && ["mentor", "admin_lead", "admin"].includes(profile.role)
  && data.policy?.user_id === profile.id && data.policy.can_read_team === true;

const mountain = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit",
});
export function mountainDate(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  const parts = Object.fromEntries(mountain.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function shiftDay(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}
function monday(day: string) {
  return shiftDay(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

export type Period = { from: string; to: string; meetingType: string };
const totals = () => ({
  attended: 0, absent: 0, excused: 0, optionalVisits: 0, late: 0, early: 0,
  minutes: 0, requests: 0, missingCheckout: 0, incomplete: 0,
  activeNotices: 0, rescindedNotices: 0,
});
export type AttendanceTotals = ReturnType<typeof totals>;
export const rate = (t: AttendanceTotals) =>
  t.attended + t.absent ? Math.round(100 * t.attended / (t.attended + t.absent)) : null;
const keys = Object.keys(totals()) as (keyof AttendanceTotals)[];
function add(into: AttendanceTotals, from: AttendanceTotals) {
  for (const k of keys) into[k] += from[k];
}
type Outcome = "Counted · attended" | "Counted · absent" | "Excused" | "Optional"
  | "Not finalized" | "Request pending" | "Missing record" | "Missing roster" | "Unresolved";
export type AttendanceDetail = {
  meeting: Meeting; studentId: string; outcome: Outcome;
  presence: string; review: string; required: boolean | null;
  checkedIn: string | null; left: string | null; minutes: number | null;
  missingCheckout: boolean; activeNotices: number; rescindedNotices: number;
};
const pair = (meeting: string, student: string) => `${meeting}/${student}`;
const present = new Set(["present", "late", "left_early"]);
function rowOutcome(meeting: Meeting, snapshot: Snapshot | undefined, row: Attendance | undefined): Outcome {
  if (!snapshot) return "Missing roster";
  if (!row) return "Missing record";
  if (row.review_status === "pending") return "Request pending";
  if (!snapshot.required || row.review_status === "not_required") return "Optional";
  if (meeting.status !== "finalized") return "Not finalized";
  if (row.review_status === "excused") return "Excused";
  return present.has(row.physical_status) ? "Counted · attended"
    : row.physical_status === "absent" ? "Counted · absent" : "Unresolved";
}

export function buildAttendanceData(data: Data, period: Period, now: number) {
  const meetings = data.meetings.filter(m => {
    const day = mountainDate(m.starts_at);
    return day && (!period.from || day >= period.from) && (!period.to || day <= period.to)
      && (period.meetingType === "all" ? m.meeting_type !== "stem_outreach" : m.meeting_type === period.meetingType);
  }).sort((a, b) => Date.parse(b.starts_at) - Date.parse(a.starts_at));
  const byMeeting = new Map(meetings.map(meeting => [meeting.id, { meeting, totals: totals() }]));
  const byWeek = new Map<string, AttendanceTotals>();
  const byMember = new Map<string, { memberId: string; name: string; totals: AttendanceTotals; details: AttendanceDetail[] }>();
  const names = new Map((data.policy?.people ?? []).map(p => [p.id, p.name]));
  for (const member of data.members) names.set(member.student_id, member.display_name);
  const pairs = new Map<string, { meetingId: string; studentId: string; snapshot?: Snapshot; row?: Attendance }>();
  for (const snapshot of data.snapshots) {
    if (byMeeting.has(snapshot.meeting_id)) pairs.set(pair(snapshot.meeting_id, snapshot.student_id),
      { meetingId: snapshot.meeting_id, studentId: snapshot.student_id, snapshot });
  }
  for (const row of data.attendance) {
    if (!byMeeting.has(row.meeting_id)) continue;
    const key = pair(row.meeting_id, row.student_id);
    const existing = pairs.get(key);
    if (existing) existing.row = row;
    else pairs.set(key, { meetingId: row.meeting_id, studentId: row.student_id, row });
  }
  const notices = new Map<string, { active: number; rescinded: number }>();
  for (const strike of data.strikes) {
    if (!byMeeting.has(strike.meeting_id)) continue;
    const counts = notices.get(strike.attendance_id) ?? { active: 0, rescinded: 0 };
    if (strike.rescinded_at) counts.rescinded += strike.quantity;
    else counts.active += strike.quantity;
    notices.set(strike.attendance_id, counts);
  }
  for (const { meetingId, studentId, snapshot, row } of pairs.values()) {
    const { meeting, totals: meetingTotals } = byMeeting.get(meetingId)!;
    const outcome = rowOutcome(meeting, snapshot, row);
    const ended = Date.parse(meeting.ends_at) <= now;
    const finalized = meeting.status === "finalized";
    const visit = !!row && present.has(row.physical_status);
    const start = Date.parse(row?.checked_in_at ?? "");
    const end = Date.parse(row?.left_at ?? "");
    const datesValid = Number.isFinite(start) && Number.isFinite(end) && end >= start;
    const minutes = visit && datesValid ? Math.floor((end - start) / 60000) : null;
    const missingCheckout = visit && Number.isFinite(start) && !row?.left_at
      && now >= Date.parse(meeting.ends_at) + 30 * 60_000;
    const strike = row && notices.get(row.id);
    const count = totals();
    count.attended = Number(outcome === "Counted · attended");
    count.absent = Number(outcome === "Counted · absent");
    count.excused = Number(outcome === "Excused");
    count.optionalVisits = Number(finalized && outcome === "Optional" && visit);
    count.late = Number(outcome === "Counted · attended" && row?.physical_status === "late");
    count.early = Number(outcome === "Counted · attended" && row?.physical_status === "left_early");
    count.minutes = finalized && snapshot && minutes !== null ? minutes : 0;
    count.requests = Number(row?.review_status === "pending");
    count.missingCheckout = Number(missingCheckout);
    count.incomplete = Number((ended || finalized) && (outcome === "Missing roster"
      || (snapshot?.required && (!row || outcome === "Unresolved"))
      || (visit && !!row?.left_at && !datesValid)));
    count.activeNotices = strike?.active ?? 0;
    count.rescindedNotices = strike?.rescinded ?? 0;
    add(meetingTotals, count);

    // Skip untouched optional placeholders; retain required and meaningful records.
    const meaningful = snapshot?.required || (ended && !snapshot) || count.incomplete
      || visit || count.requests || row?.notice_at || strike;
    if (!meaningful) continue;
    const member = byMember.get(studentId) ?? {
      memberId: studentId, name: names.get(studentId) || "Name unavailable", totals: totals(), details: [],
    };
    add(member.totals, count);
    member.details.push({ meeting, studentId, outcome, presence: row?.physical_status ?? "",
      review: row?.review_status ?? "", required: snapshot?.required ?? null,
      checkedIn: row?.checked_in_at ?? null, left: row?.left_at ?? null, minutes, missingCheckout,
      activeNotices: count.activeNotices, rescindedNotices: count.rescindedNotices,
    });
    byMember.set(studentId, member);
  }
  const overall = totals();
  for (const { meeting, totals: meetingTotals } of byMeeting.values()) {
    add(overall, meetingTotals);
    const week = monday(mountainDate(meeting.starts_at));
    if (!byWeek.has(week)) byWeek.set(week, totals());
    add(byWeek.get(week)!, meetingTotals);
  }
  return { overall, meetings: [...byMeeting.values()],
    weekly: [...byWeek].map(([week, totals]) => ({ week, totals })),
    members: [...byMember.values()].sort((a, b) => a.name.localeCompare(b.name)).map(member => ({
      ...member, details: member.details.sort((a, b) => Date.parse(b.meeting.starts_at) - Date.parse(a.meeting.starts_at)),
    })),
    finalized: meetings.filter(m => m.status === "finalized").length,
    unfinished: meetings.filter(m => m.status !== "finalized" && Date.parse(m.ends_at) <= now).length,
  };
}
