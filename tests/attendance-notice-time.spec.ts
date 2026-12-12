import { expect, test } from "@playwright/test";
import { defaultNoticeTime, noticeTimeInput, resolveNoticeTime } from "../src/attendance/notice-time";

test("a Tuesday evening Mountain meeting prefills Tuesday even after UTC midnight", () => {
  const start = "2026-12-16T01:00:00Z", end = "2026-12-16T04:00:00Z";
  const before = Date.parse("2026-12-12T00:00:00Z");
  expect(defaultNoticeTime(start,end,"late",null,before)).toBe("2026-12-15T18:15");
  expect(defaultNoticeTime(start,end,"early",null,before)).toBe("2026-12-15T20:45");
  expect(resolveNoticeTime("2026-12-15T19:00",start,end,null,before)).toBe("2026-12-16T02:00:00.000Z");
  expect(() => resolveNoticeTime("2026-12-16T19:00",start,end,null,before)).toThrow(/during this meeting/);
  expect(noticeTimeInput("2026-09-10T17:45:00Z")).toBe("2026-09-10T11:45");
});
