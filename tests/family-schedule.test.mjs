import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dates, isUpcoming } from '../public/families/dates.mjs';
import { familyCalendar } from '../scripts/write-family-calendar.mjs';

test('cards roll forward at the end of a meeting and at local midnight for a regional', () => {
  const next = (type, stamp) => dates.find(e => e.type === type && isUpcoming(e, new Date(stamp)))?.id;
  assert.equal(next('meeting', '2026-12-02T03:00:00Z'), 'lab-2026-12-01');
  assert.equal(next('meeting', '2026-12-02T04:01:00Z'), 'lab-2026-12-08');
  assert.equal(next('meeting', '2026-12-16T04:01:00Z'), undefined);
  assert.equal(next('milestone', '2027-01-09T16:59:00Z'), 'kickoff-2027');
  assert.equal(next('milestone', '2027-03-21T05:59:59Z'), 'heartland-2027');
  assert.equal(next('milestone', '2027-03-21T06:00:00Z'), 'denver-2027');
});

test('download and subscription are the same public data with stable IDs and correct dates', () => {
  const generated = familyCalendar();
  assert.equal(readFileSync(new URL('../public/families/4418-family-schedule.ics', import.meta.url), 'utf8'), generated);
  assert.equal(new Set(dates.map(e => e.id)).size, dates.length);
  assert.equal(generated.match(/BEGIN:VEVENT/g).length, dates.length);
  assert.match(generated, /DTSTART:20261202T010000Z\r\nDTEND:20261202T040000Z/);
  assert.match(generated, /DTSTART:20270109T170000Z/);
  assert.match(generated, /DTSTART;VALUE=DATE:20270317\r\nDTEND;VALUE=DATE:20270321/);
  assert.ok(generated.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.doesNotMatch(generated, /zoom\.us|calendar\.google\.com|ATTENDEE|ORGANIZER|CLASS:PRIVATE/i);
});
