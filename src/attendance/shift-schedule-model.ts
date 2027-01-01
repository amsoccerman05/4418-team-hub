import type { Data, Profile } from "./service";
export const weekDays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
// Standard build-season hours in Mountain Time. Actual rostered meetings
// supply their own times; these defaults only fill the manual declaration.
const regularHours = {1: [1050, 1260], 2: [1050, 1260], 4: [1050, 1260], 5: [1050, 1260], 6: [540, 960]} as const;
export const isRegularShiftDay = (day: number): day is keyof typeof regularHours =>
  Object.prototype.hasOwnProperty.call(regularHours, day);
export function defaultShiftDrafts(): ShiftDraft[] {
  return weekDays.map((_, i) => {
    const day = i + 1;
    const times = isRegularShiftDay(day) ? regularHours[day] : null;
    return { checked: day === 6, start: times ? inputTime(times[0]) : "", end: times ? inputTime(times[1]) : "" };
  });
}

export const commitments = { full_time: "Full-time", part_time: "Part-time" } as const;
export const decisions = { check_hours: "Review your weekly hours", check_times: "Review your selected days or times", talk_to_mentor: "Talk with a mentor before resubmitting" } as const;
export const statuses = { pending: "Pending review", approved: "Approved", changes_requested: "Changes requested", withdrawn: "Withdrawn" } as const;
export type Commitment = keyof typeof commitments;
export const requiredMinutes: Record<Commitment, number> = { full_time: 960, part_time: 600 };
export type Decision = keyof typeof decisions;
export type ShiftStatus = keyof typeof statuses;
export type Shift = { day: number; start: number; end: number };
export type ShiftDraft = { checked: boolean; start: string; end: string };
export type Declaration = {
  id: string; student_id: string; commitment: Commitment; effective_week: string; shifts: Shift[];
  status: ShiftStatus; kickoff_start?: string | null; season_session_ids?: string[] | null; season_planned_minutes?: number | null; season_weekdays?: number[] | null; submitted_at: string; reviewed_at: string | null; decision: Decision | null;
};

export const maySubmitShifts = (p: Profile, data: Data) =>
  p.active && data.policy?.user_id === p.id && data.policy.can_participate === true;
export const mayManageShiftMeetings = (p: Profile, data: Data) =>
  p.active && ["admin_lead", "mentor", "admin"].includes(p.role)
  && data.policy?.user_id === p.id && data.policy.can_manage_meetings === true;

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit",
});
const displayDate = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" });
export const kickoffShiftWeek = "2027-01-11";
export function mountainDate(now = new Date()) {
  const parts = Object.fromEntries(dateFormat.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function currentWeek(now = new Date()) {
  const date = new Date(mountainDate(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  return date.toISOString().slice(0, 10);
}
export const weekLabel = (week: string) => displayDate.format(new Date(week + "T00:00:00Z"));

export function parseShifts(rows: ShiftDraft[]) {
  const shifts: Shift[] = [];
  const minutes = (time: string) => {
    const m = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(time);
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  };
  for (const [i, row] of rows.entries()) {
    if (!row.checked) continue;
    const start = minutes(row.start), end = minutes(row.end);
    if (!(end > start)) return { shifts: [], error: `${weekDays[i]}: choose an end time after the start time.` };
    shifts.push({ day: i + 1, start, end });
  }
  return { shifts, error: shifts.length ? "" : "Choose at least one day and add its hours." };
}

export function weekIsValid(week: string, earliest: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || week < earliest) return false;
  const d = new Date(week + "T00:00:00Z");
  return d.getUTCDay() === 1 && d.toISOString().slice(0, 10) === week;
}
export const plannedMinutes = (shifts: Shift[]) => shifts.reduce((total, s) => total + s.end - s.start, 0);
// There are at most four selectable weekdays. Try each combination so a
// shorter day or overlapping meetings cannot be counted as interchangeable.
export function weekdaysNeeded<T>(remainingDays: T[], target: number, totalWith: (extra: T[]) => number): number | null {
  let best = Infinity;
  for (let mask = 0; mask < 2 ** remainingDays.length; mask++) {
    const extra = remainingDays.filter((_, i) => mask & (1 << i));
    if (extra.length < best && totalWith(extra) >= target) best = extra.length;
  }
  return Number.isFinite(best) ? best : null;
}

export function manualShiftGuidance(rows: ShiftDraft[], commitment: Commitment) {
  const { shifts, error } = parseShifts(rows);
  const minutes = error ? 0 : plannedMinutes(shifts);
  const target = requiredMinutes[commitment];
  const remaining = rows.flatMap((row, i) => {
    if (row.checked || !isRegularShiftDay(i + 1) || i === 5) return [];
    const result = parseShifts(rows.map((r, j) => ({ ...r, checked: j === i })));
    return result.error ? [] : [plannedMinutes(result.shifts)];
  });
  return {
    minutes, target, error,
    needed: error ? null : weekdaysNeeded(remaining, target, extra => minutes + extra.reduce((a,b) => a + b, 0)),
  };
}

// The manual fallback uses its editable day/time values; it does not invent
// meetings or change Attendance. Preserve chosen days and Saturday.
export function minimumManualDays(rows: ShiftDraft[], commitment: Commitment): number[] | null {
  if (parseShifts(rows).error) return null;
  const remaining = rows.flatMap((row,i) => !row.checked && isRegularShiftDay(i+1) && i!==5 ? [i] : []);
  let best: { indices: number[]; minutes: number } | undefined;
  for (let mask=0; mask<2**remaining.length; mask++) {
    const indices=remaining.filter((_,i)=>mask & (1 << i));
    const result=parseShifts(rows.map((row,i)=>({...row,checked:row.checked || indices.includes(i)})));
    if(result.error) continue;
    const minutes=plannedMinutes(result.shifts);
    if(minutes < requiredMinutes[commitment]) continue;
    if(!best || indices.length < best.indices.length || (indices.length===best.indices.length && minutes < best.minutes)) best={indices,minutes};
  }
  return best?.indices ?? null;
}

export function weekdayGuidance(needed: number | null) {
  if (needed === null) return "The available weekdays can’t reach your target.";
  if (!needed) return "You’ve reached your target.";
  return `Pick at least ${needed} more weekday${needed === 1 ? "" : "s"}. Your total depends on which meetings you choose.`;
}

export const minutesLabel = (m: number) => `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
export const inputTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const clock = (m: number) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, "0")} ${m < 720 ? "AM" : "PM"}`;
export const shiftLabel = (s: Shift) => `${weekDays[s.day - 1]}: ${clock(s.start)} to ${clock(s.end)}`;

export const shiftStartDate = (row: Declaration) => row.kickoff_start ?? row.effective_week;

export function effectiveDeclarations(rows: Declaration[], week: string, today = week) {
  const approved = rows.filter(r => r.status === "approved" && (!r.season_session_ids
    || String(new Date(Date.parse(r.effective_week+"T00:00:00Z")+3*86400000).getUTCFullYear()) ===
       String(new Date(Date.parse(week+"T00:00:00Z")+3*86400000).getUTCFullYear()) || r.effective_week > week)).sort((a, b) =>
    b.effective_week.localeCompare(a.effective_week) || b.submitted_at.localeCompare(a.submitted_at));
  return {
    current: approved.find(r => shiftStartDate(r) <= today),
    upcoming: [...new Map(approved.filter(r => shiftStartDate(r) > today).reverse().map(r => [r.effective_week, r])).values()]
      .sort((a,b) => a.effective_week.localeCompare(b.effective_week)),
  };
}
