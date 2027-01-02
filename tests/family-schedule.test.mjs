import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { dates, isUpcoming } from '../public/families/dates.mjs';
import { eventsFromSchedule, calendar } from '../supabase/functions/family-calendar/calendar.mjs';
import { familyCalendar } from '../scripts/write-family-calendar.mjs';

test('cards roll forward at the end of a meeting and at local midnight for a regional', () => {
  const next = (type, stamp) => dates.find(e => e.type === type && isUpcoming(e, new Date(stamp)))?.id;
  assert.equal(next('meeting', '2026-12-02T03:00:00Z'), 'lab-2026-12-01');
  assert.equal(next('meeting', '2026-12-02T04:01:00Z'), 'lab-2026-12-08');
  assert.equal(next('meeting', '2026-12-16T04:01:00Z'), 'build-2027-01-10');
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
  assert.match(generated, /UID:kickoff-2027@frc4418\.org\r\nDTSTAMP:[^\r]+\r\nDTSTART:20270109T160000Z\r\nDTEND:20270109T230000Z\r\nSUMMARY:Team kickoff/);
  assert.match(generated, /DTSTART;VALUE=DATE:20270317\r\nDTEND;VALUE=DATE:20270321/);
  assert.ok(generated.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.doesNotMatch(generated, /zoom\.us|calendar\.google\.com|ATTENDEE|ORGANIZER|CLASS:PRIVATE/i);
});

test('build schedule respects school closures, regional travel and Mountain daylight time', () => {
  const byId = id => dates.find(event => event.id === id);
  assert.equal(byId('build-2027-01-10').start, '2027-01-10T09:00:00-07:00');
  assert.equal(byId('build-2027-01-10').end, '2027-01-10T16:00:00-07:00');
  assert.equal(byId('build-2027-01-11').start, '2027-01-11T17:30:00-07:00');
  for (const day of ['2027-01-18','2027-02-15','2027-03-15','2027-03-16','2027-03-18','2027-03-20','2027-04-08']) assert.equal(byId('build-' + day), undefined);
  assert.equal(byId('build-2027-03-22').start, '2027-03-22T17:30:00-06:00');
  assert.equal(byId('build-2027-04-06').end, '2027-04-06T21:00:00-06:00');
  assert.equal(byId('heartland-load-in-2027'), undefined);
  assert.equal(byId('denver-load-in-2027'), undefined);
  assert.equal(dates.filter(event => event.id.startsWith('build-')).length, 56);
});

test('Families shows Saturday kickoff before the optional Sunday follow-up', () => {
  const script = readFileSync(new URL('../public/families/families.mjs', import.meta.url), 'utf8').replace(/^import .*\n/, '').replace('void refreshSchedule();','render(dates);').replace('setInterval(refreshSchedule, 60000);','');
  const makeNode = () => ({
    children: [], textContent: '',
    querySelector: () => ({ remove() {} }),
    replaceChildren(){this.children=[];},
    append(child) { this.children.push(child); }
  });
  const render = stamp => {
    const nodes = new Map();
    runInNewContext(script, {
      dates: eventsFromSchedule(dates.filter(e=>e.id.startsWith('build-')||e.id==='kickoff-2027').map(e=>({...e,version:1,optional:e.id==='build-2027-01-10',required:e.id==='kickoff-2027'}))), updated: '2026-12-13', isUpcoming: event => isUpcoming(event, new Date(stamp)),
      navigator: {}, document: {
        createElement: makeNode,
        getElementById: id => {
          if (!nodes.has(id)) nodes.set(id, makeNode());
          return nodes.get(id);
        }
      }
    });
    return nodes;
  };
  let view = render('2026-12-20T00:00:00Z');
  assert.equal(view.get('next-meeting').children[0].textContent, 'Team kickoff');
  assert.equal(view.get('next-milestone').children[0].textContent, 'Heartland Regional');
  assert.equal(view.get('upcoming').children[1].children.at(-1).textContent, 'Optional');
  view = render('2027-01-09T23:01:00Z');
  assert.equal(view.get('next-meeting').children[0].textContent, 'Kickoff planning meeting');
  assert.equal(view.get('next-meeting').children.at(-1).textContent, 'Optional meeting.');
});

test('live feed preserves stable UIDs, safe names, optional badge and Mountain times', () => {
 const row={id:'build-2027-01-10',title:'Kickoff planning meeting',start:'2027-01-10T09:00:00-07:00',end:'2027-01-10T16:00:00-07:00',optional:true,required:false,version:2,student_id:'NEVER-SHARE',code_hash:'NEVER-SHARE'};
 const events=eventsFromSchedule([row]);const feed=calendar(events);
 assert.match(feed,/UID:build-2027-01-10@frc4418.org/);
 assert.match(feed,/SUMMARY:Kickoff planning meeting \(optional\)/);
 assert.doesNotMatch(feed,/NEVER-SHARE|student_id|code_hash/);
 assert.match(calendar(eventsFromSchedule([{...row,start:'2027-01-10T11:00:00-07:00',end:'2027-01-10T18:00:00-07:00',version:3}])),/DTSTART:20270110T180000Z/);
 assert.throws(()=>eventsFromSchedule([{...row,title:'Private student discussion'}]));
 assert.throws(()=>eventsFromSchedule([row,row]));
 assert.equal(calendar(eventsFromSchedule([])).includes('build-2027-01-10'),false);
});
