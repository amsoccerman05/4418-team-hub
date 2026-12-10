import { expect, test } from "@playwright/test";
import { seasonPlan } from "../src/attendance/season-shift-plan";

const meeting = (id: string, starts_at: string, ends_at: string) => ({id,title:id,starts_at,ends_at});
const sessions = [
  meeting("mon","2027-01-12T00:30:00Z","2027-01-12T04:00:00Z"),
  meeting("tue","2027-01-13T00:30:00Z","2027-01-13T04:00:00Z"),
  meeting("wed","2027-01-14T00:30:00Z","2027-01-14T04:00:00Z"),
  meeting("thu","2027-01-15T00:30:00Z","2027-01-15T04:00:00Z"),
  meeting("sat","2027-01-16T16:00:00Z","2027-01-16T23:00:00Z"),
  meeting("sun","2027-01-17T16:00:00Z","2027-01-17T23:00:00Z"),
  meeting("next-week","2027-01-19T00:30:00Z","2027-01-19T04:00:00Z"),
];
test("both commitments include the Mountain Saturday and count only the selected week", () => {
  const selected = new Set(["mon","next-week","wed","sun"]);
  const part = seasonPlan("2027-01-11",sessions,selected,"part_time");
  expect(part.meetings.map(s=>s.id)).toEqual(["mon","tue","thu","sat"]);
  expect(part.selected.map(s=>s.id)).toEqual(["mon","sat"]);
  expect(part.minutes).toBe(630);
  expect(part.missing).toBe(0);
  const full = seasonPlan("2027-01-11",sessions,selected,"full_time");
  expect(full.missing).toBe(330);
  expect(seasonPlan("2027-01-11",sessions,new Set(["mon","tue","thu"]),"full_time").minutes).toBe(1050);
});
test("a canceled Saturday is never fabricated and overlapping meetings don't double count", () => {
  const overlapping = meeting("overlap","2027-01-12T01:00:00Z","2027-01-12T05:00:00Z");
  const plan = seasonPlan("2027-01-11",[sessions[0],overlapping],new Set(["mon","overlap"]),"part_time");
  expect(plan.saturdayScheduled).toBe(false);
  expect(plan.minutes).toBe(270);
  expect(plan.missing).toBe(330);
});
