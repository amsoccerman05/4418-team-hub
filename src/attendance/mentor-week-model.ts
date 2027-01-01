import type { Meeting } from "./service";
import { currentWeek, mountainDate } from "./shift-schedule-model";

export type MentorAvailability = "confirmed" | "tentative" | "unavailable" | "";
export type Coverage = {
  mentors: { name: string; mine: boolean; availability: Exclude<MentorAvailability, ""> }[];
  parents: { id: string; name: string; availability: "confirmed" | "tentative" }[];
};
export function addWeek(week: string, offset: number) {
  const d = new Date(week + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 7 * offset);
  return d.toISOString().slice(0, 10);
}
export function defaultMentorWeek(now = new Date()) {
  const day = new Date(mountainDate(now) + "T00:00:00Z").getUTCDay();
  return addWeek(currentWeek(now), day === 6 || day === 0 ? 1 : 0);
}
export function meetingsInWeek(meetings: Meeting[], week: string) {
  const end = addWeek(week, 1);
  return meetings.filter(m => {
    const day = mountainDate(new Date(m.starts_at));
    return day >= week && day < end;
  }).sort((a,b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id));
}
export function editableCoverage(meeting: Meeting, now = Date.now()) {
  return Date.parse(meeting.ends_at) > now && !["closed", "finalized"].includes(meeting.status);
}
export const ownAvailability = (coverage?: Coverage | null): MentorAvailability => coverage?.mentors.find(m=>m.mine)?.availability ?? "";
export function coverageCounts(coverage: Coverage) {
  return {
    confirmed: coverage.mentors.filter(m=>m.availability === "confirmed").length,
    tentative: coverage.mentors.filter(m=>m.availability === "tentative").length,
    unavailable: coverage.mentors.filter(m=>m.availability === "unavailable").length,
    parents: coverage.parents.filter(m=>m.availability === "confirmed").length,
  };
}
