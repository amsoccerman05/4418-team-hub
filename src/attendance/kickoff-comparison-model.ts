import { buildAttendanceTiming, type MeetingOpening } from "./attendanceTiming";
import { buildAttendanceData, mountainDate, shiftDay } from "./dataDashboard";
import type { Data } from "./service";

// FIRST's published 2026 and 2027 kickoff dates. Date windows use Mountain Time.
// https://www.firstinspires.org/community-blog/2026-just-a-few-days-until-kickoff
// https://www.firstinspires.org/programs/frc/game-and-season
export const kickoff2026 = "2026-01-10";
export const kickoff2027 = "2027-01-09";
const dayMs = 86400000;
const fromDate = (d: string) => Date.parse(d + "T00:00:00Z");

export function kickoffWindows(now: number, weeks: number) {
  const requested = Math.max(1,Math.min(6,Math.floor(weeks))) * 7;
  const days = Math.max(0,Math.min(requested,Math.floor((fromDate(mountainDate(now))-fromDate(kickoff2027))/dayMs)));
  return { days, requested,
    baseline: { from: kickoff2026, to: shiftDay(kickoff2026,(days || requested)-1) },
    current: { from: kickoff2027, to: days > 0 ? shiftDay(kickoff2027,days-1) : null },
  };
}

export function kickoffStats(data: Data, dates: { from: string; to: string }, meetingType: string, now: number, openings?: MeetingOpening[]) {
  const attendance = buildAttendanceData(data,{...dates,meetingType},now);
  const { overall, finalized, meetings } = attendance;
  const timing = buildAttendanceTiming(data, meetings.map(m=>m.meeting),openings ?? []).overall;
  return {
    finalized, incomplete: overall.incomplete, excused: overall.excused,
    absences: { n: overall.absent, d: overall.attended + overall.absent },
    late: openings === undefined ? undefined : { n: timing.late, d: timing.comparable },
    early: { n: timing.early, d: timing.checkouts },
    checkIns: timing.checkIns, comparable: openings === undefined ? undefined : timing.comparable,
    notices: overall.activeNotices + overall.rescindedNotices,
  };
}
export type KickoffStats = ReturnType<typeof kickoffStats>;
export function perHundred(sample?: {n:number;d:number}) {
  return sample?.d ? Math.round(1000*sample.n/sample.d)/10 : null;
}
