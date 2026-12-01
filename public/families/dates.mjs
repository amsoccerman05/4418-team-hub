// Public content only. Never paste private calendar event data here.
// After changing dates, run: node scripts/write-family-calendar.mjs
export const updated = '2026-11-30';
const meeting = (day) => ({
  id: 'lab-' + day, type: 'meeting', title: 'Team meeting',
  start: day + 'T18:00:00-07:00', end: day + 'T21:00:00-07:00',
  location: 'STEM School Highlands Ranch · lab entrance'
});
export const dates = [
  meeting('2026-12-01'),
  meeting('2026-12-08'),
  meeting('2026-12-15'),
  {
    id: 'kickoff-2027', type: 'milestone', title: 'FIRST season kickoff',
    start: '2027-01-09T10:00:00-07:00',
    note: 'This is the broadcast time. Team arrival and location will be shared separately.',
    url: 'https://www.firstinspires.org/programs/frc/game-and-season'
  },
  {
    id: 'heartland-2027', type: 'milestone', title: 'Heartland Regional', allDay: true,
    start: '2027-03-17', end: '2027-03-21', location: 'Mill Valley High School · Shawnee, KS',
    note: 'Dates listed by FIRST. Team arrival and travel details will follow.',
    url: 'https://frc-events.firstinspires.org/2027/ksla'
  },
  {
    id: 'denver-2027', type: 'milestone', title: 'Denver Regional', allDay: true,
    start: '2027-04-07', end: '2027-04-11', location: 'Ritchie Center · University of Denver',
    note: 'Dates listed by FIRST. Team arrival and meal logistics will follow.',
    url: 'https://frc-events.firstinspires.org/2027/code'
  }
];

const mountainDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit'
});
export function isUpcoming(event, now = new Date()) {
  if (!event.allDay) return now.getTime() <= Date.parse(event.end || event.start);
  const parts = Object.fromEntries(mountainDay.formatToParts(now).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-') < event.end;
}
