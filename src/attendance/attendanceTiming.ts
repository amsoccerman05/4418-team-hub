import { mountainDate, shiftDay } from "./dataDashboard";
import type { Data, Meeting } from "./service";

const grace = 15 * 60_000;
const visitStatuses = new Set(["present", "late", "left_early"]);
const studentRoles = new Set(["student", "project_lead", "lead", "admin_lead"]);

export type MeetingOpening = { meeting_id: string; performed_at: string };
type TimingCounts = { late: number; early: number; checkIns: number; comparable: number; checkouts: number };
const counts = (): TimingCounts => ({ late: 0, early: 0, checkIns: 0, comparable: 0, checkouts: 0 });

export function buildAttendanceTiming(data: Data, filtered: Meeting[], openings: MeetingOpening[]) {
  const meetings = new Map(filtered.filter(m => m.status === "finalized").map(m => [m.id, m]));
  const opened = new Map<string, number>();
  for (const row of openings) {
    const meeting = meetings.get(row.meeting_id);
    if (!meeting) continue;
    const time = Date.parse(row.performed_at);
    const start = Date.parse(meeting.starts_at), end = Date.parse(meeting.ends_at);
    if (Number.isFinite(time) && time >= start - 30 * 60_000 && time < end
      && time < (opened.get(meeting.id) ?? Infinity)) opened.set(meeting.id, time);
  }
  const studentIds = new Set((data.policy?.people ?? []).filter(p => studentRoles.has(p.role)).map(p => p.id));
  const lateStudents = new Set<string>(), earlyStudents = new Set<string>();
  const overall = counts();
  const byMeeting = new Map([...meetings.keys()].map(id => [id, counts()]));
  const byWeek = new Map<string, TimingCounts>();
  const moveCount = (week: TimingCounts, meeting: TimingCounts, key: keyof TimingCounts) => {
    overall[key]++;
    week[key]++;
    meeting[key]++;
  };
  const weekOf = (meeting: Meeting) => {
    const day = mountainDate(meeting.starts_at);
    return shiftDay(day, -((new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7));
  };
  for (const meeting of meetings.values()) {
    const week = weekOf(meeting);
    if (!byWeek.has(week)) byWeek.set(week, counts());
  }
  for (const row of data.attendance) {
    const meeting = meetings.get(row.meeting_id);
    if (!meeting || !studentIds.has(row.student_id) || !visitStatuses.has(row.physical_status)) continue;
    const arrival = Date.parse(row.checked_in_at ?? ""), departure = Date.parse(row.left_at ?? "");
    const end = Date.parse(meeting.ends_at), start = Date.parse(meeting.starts_at);
    if (!Number.isFinite(arrival) || arrival < start - 30 * 60_000 || arrival >= end) continue;
    const week = byWeek.get(weekOf(meeting))!, totals = byMeeting.get(meeting.id)!;
    moveCount(week, totals, "checkIns");
    const open = opened.get(meeting.id);
    if (open !== undefined && arrival >= open) {
      moveCount(week, totals, "comparable");
      if (arrival >= open + grace) {
        moveCount(week, totals, "late");
        lateStudents.add(row.student_id);
      }
    }
    if (Number.isFinite(departure) && departure >= arrival) {
      moveCount(week, totals, "checkouts");
      if (departure < end) {
        moveCount(week, totals, "early");
        earlyStudents.add(row.student_id);
      }
    }
  }
  return { overall, byMeeting, byWeek, opened, lateStudents: lateStudents.size, earlyStudents: earlyStudents.size };
}
export type AttendanceTiming = ReturnType<typeof buildAttendanceTiming>;
