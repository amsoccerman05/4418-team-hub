import { currentWeek, type Commitment } from "./shift-schedule-model";

export type SeasonSession = { id: string; title: string; starts_at: string; ends_at: string; phase?: "build" | "competition" | null };
export const requiredMinutes: Record<Commitment, number> = { full_time: 960, part_time: 600 };

const localDay = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Denver" });
export function seasonPlan(week: string, sessions: SeasonSession[], weekdaySelection: ReadonlySet<string>, commitment: Commitment) {
  const meetings = sessions.flatMap(meeting => {
    const start = Date.parse(meeting.starts_at), end = Date.parse(meeting.ends_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || currentWeek(new Date(start)) !== week) return [];
    const day = localDay.format(start);
    if (day === "Sun") return [];
    return [{ ...meeting, start, end, saturday: day === "Sat" }];
  }).sort((a,b) => a.start - b.start || a.id.localeCompare(b.id));
  const unique = [...new Map(meetings.map(m => [m.id, m])).values()];
  const selected = unique.filter(m => m.saturday || weekdaySelection.has(m.id));
  // Credit elapsed time once if two sessions overlap.
  let total = 0, latestEnd = -Infinity;
  for (const m of selected) {
    total += Math.max(0, m.end - Math.max(m.start, latestEnd));
    latestEnd = Math.max(latestEnd, m.end);
  }
  const minutes = Math.floor(total / 60_000);
  const target = requiredMinutes[commitment];
  return {
    meetings: unique, selected, minutes, target,
    missing: Math.max(0, target - minutes),
    saturdayScheduled: unique.some(m => m.saturday),
  };
}
