import { test, expect } from "@playwright/test";
import { defaultMentorWeek, meetingsInWeek, editableCoverage, coverageCounts, ownAvailability } from "../src/attendance/mentor-week-model";
import type { Meeting } from "../src/attendance/service";
const meeting=(id:string,starts_at:string,ends_at:string,status="draft")=>({id,starts_at,ends_at,status,title:id} as Meeting);
test("Mountain-time weeks open next week on Saturday and Sunday across DST and year boundaries",()=>{
  expect(defaultMentorWeek(new Date("2027-01-09T06:59:59Z"))).toBe("2027-01-04"); // Friday in Denver
  expect(defaultMentorWeek(new Date("2027-01-09T07:00:00Z"))).toBe("2027-01-11");
  expect(defaultMentorWeek(new Date("2027-01-11T06:59:59Z"))).toBe("2027-01-11");
  expect(defaultMentorWeek(new Date("2027-01-11T07:00:00Z"))).toBe("2027-01-11");
  expect(defaultMentorWeek(new Date("2027-03-14T07:00:00Z"))).toBe("2027-03-15");
  expect(defaultMentorWeek(new Date("2027-01-02T17:00:00Z"))).toBe("2027-01-04");
});
test("includes all scheduled sessions in local week, including same-day sessions and Sunday evening",()=>{
  const rows = [meeting("sun","2027-01-18T04:00:00Z","2027-01-18T05:00:00Z"),meeting("next","2027-01-18T07:00:00Z","2027-01-18T08:00:00Z"),meeting("mon","2027-01-11T07:00:00Z","2027-01-11T08:00:00Z"),meeting("mon2","2027-01-11T09:00:00Z","2027-01-11T10:00:00Z"),meeting("prev","2027-01-11T06:59:00Z","2027-01-11T08:00:00Z")];
  expect(meetingsInWeek(rows,"2027-01-11").map(m=>m.id)).toEqual(["mon","mon2","sun"]);
  expect(editableCoverage({...rows[2],status:"closed"},Date.parse("2027-01-10"))).toBe(false);
  expect(editableCoverage(rows[2],Date.parse("2027-01-12"))).toBe(false);
});
test("empty responses are never counted as unavailable; parents remain separate",()=>{
  const data={mentors:[{name:"Synthetic",mine:false,availability:"tentative" as const}],parents:[{id:"p",name:"Synthetic Parent",availability:"confirmed" as const}]};
  expect(ownAvailability(data)).toBe("");expect(coverageCounts(data)).toEqual({confirmed:0,tentative:1,unavailable:0,parents:1});
});
