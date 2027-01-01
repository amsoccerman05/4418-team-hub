import { currentWeek, isRegularShiftDay, requiredMinutes, weekdaysNeeded, type Commitment } from "./shift-schedule-model";

export type SeasonSession = { id: string; title: string; starts_at: string; ends_at: string; phase?: "build" | "competition" | null };

const localDay = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Denver" });
export const meetingDay = (stamp: string | number) => {
  const date = new Date(stamp);
  return Number.isFinite(date.getTime()) ? ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(localDay.format(date)) + 1 : 0;
};
export function seasonPlan(week: string, sessions: SeasonSession[], weekdaySelection: ReadonlySet<string>, commitment: Commitment) {
  const meetings = sessions.flatMap(meeting => {
    const start = Date.parse(meeting.starts_at), end = Date.parse(meeting.ends_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || currentWeek(new Date(start)) !== week) return [];
    const day = meetingDay(start);
    if (!isRegularShiftDay(day)) return [];
    return [{ ...meeting, start, end, saturday: day === 6 }];
  }).sort((a,b) => a.start - b.start || a.id.localeCompare(b.id));
  const unique = [...new Map(meetings.map(m => [m.id, m])).values()];
  const selected = unique.filter(m => m.saturday || weekdaySelection.has(m.id));
  const minutes = elapsedMinutes(selected);
  const target = requiredMinutes[commitment];
  const remainingDays = [...new Set(unique.filter(m => !m.saturday && !weekdaySelection.has(m.id))
    .map(m => meetingDay(m.start)))];
  const needed = weekdaysNeeded(remainingDays, target, extra => elapsedMinutes(unique.filter(m =>
    m.saturday || weekdaySelection.has(m.id) || extra.includes(meetingDay(m.start)))));
  return {
    meetings: unique, selected, minutes, target, needed,
    missing: Math.max(0, target - minutes),
    saturdayScheduled: unique.some(m => m.saturday),
  };
}

// Credit elapsed time once if two sessions overlap. Meetings are sorted by start.
export function elapsedMinutes(selected: {start: number; end: number}[]) {
  let total = 0, latestEnd = -Infinity;
  for (const m of selected) {
    total += Math.max(0, m.end - Math.max(m.start, latestEnd));
    latestEnd = Math.max(latestEnd, m.end);
  }
  return Math.floor(total / 60_000);
}

// Choose only whole weekdays, with Saturday already included. Preserve the
// student's own choices; among adequate additions, use the fewest days and
// then the least extra time. Deterministic ties prefer the earlier weekday.
export function minimumSeasonDays(week: string, sessions: SeasonSession[], chosenDays: ReadonlySet<number>, commitment: Commitment): number[] | null {
  const initial = seasonPlan(week, sessions, new Set(sessions.filter(m => chosenDays.has(meetingDay(m.starts_at))).map(m => m.id)), commitment);
  if (!initial.saturdayScheduled) return null;
  const available = [...new Set(initial.meetings.filter(m => !m.saturday).map(m => meetingDay(m.start)))];
  const selected = available.filter(day => chosenDays.has(day));
  const remaining = available.filter(day => !chosenDays.has(day));
  let best: { days: number[]; added: number; minutes: number } | undefined;
  for (let mask = 0; mask < 2 ** remaining.length; mask++) {
    const extra = remaining.filter((_, i) => mask & (1 << i));
    const days = [...selected, ...extra].sort((a,b) => a-b);
    const minutes = elapsedMinutes(initial.meetings.filter(m => m.saturday || days.includes(meetingDay(m.start))));
    if (minutes < initial.target) continue;
    if (!best || extra.length < best.added || (extra.length === best.added && minutes < best.minutes)) {
      best = { days, added: extra.length, minutes };
    }
  }
  return best?.days ?? null;
}
