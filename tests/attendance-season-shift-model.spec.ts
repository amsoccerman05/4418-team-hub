import { expect, test } from "@playwright/test";
import { minimumSeasonDays, seasonPlan } from "../src/attendance/season-shift-plan";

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
  expect(part.needed).toBe(0);
  const full = seasonPlan("2027-01-11",sessions,selected,"full_time");
  expect(full.missing).toBe(330);
  expect(full.needed).toBe(2);
  expect(seasonPlan("2027-01-11",sessions,new Set(),"full_time").needed).toBe(3);
  expect(seasonPlan("2027-01-11",sessions,new Set(["mon","tue","thu"]),"full_time").minutes).toBe(1050);
});
test("a canceled Saturday is never fabricated and overlapping meetings don't double count", () => {
  const overlapping = meeting("overlap","2027-01-12T01:00:00Z","2027-01-12T05:00:00Z");
  const plan = seasonPlan("2027-01-11",[sessions[0],overlapping],new Set(["mon","overlap"]),"part_time");
  expect(plan.saturdayScheduled).toBe(false);
  expect(plan.minutes).toBe(270);
  expect(plan.missing).toBe(330);
  expect(plan.needed).toBeNull();
});

test("weekday guidance accounts for shorter meetings and counts split sessions as one day", () => {
  const short = meeting("fri", "2027-01-15T23:00:00Z", "2027-01-16T00:00:00Z");
  const first = meeting("split1", "2027-01-12T23:00:00Z", "2027-01-13T01:00:00Z");
  const second = meeting("split2", "2027-01-13T01:30:00Z", "2027-01-13T03:30:00Z");
  const offered = [short,first,second,sessions[4]];
  expect(seasonPlan("2027-01-11",offered,new Set(),"part_time").needed).toBe(1);
  expect(seasonPlan("2027-01-11",offered,new Set(["fri"]),"part_time").needed).toBe(1);
  expect(seasonPlan("2027-01-11",offered,new Set(["split1","split2"]),"part_time").needed).toBe(0);
  expect(seasonPlan("2027-01-11",offered,new Set(),"full_time").needed).toBeNull();
});


test("minimum suggestion preserves chosen weekdays and prefers a smaller adequate total", () => {
  const extraLong = meeting("fri", "2027-01-16T00:30:00Z", "2027-01-16T05:30:00Z");
  expect(minimumSeasonDays("2027-01-11",[...sessions,extraLong],new Set(),"part_time")).toEqual([1]);
  expect(minimumSeasonDays("2027-01-11",[...sessions,extraLong],new Set([4]),"full_time")).toEqual([1,2,4]);
  expect(minimumSeasonDays("2027-01-11",sessions.filter(s=>s.id!=="sat"),new Set(),"part_time")).toBeNull();
});
