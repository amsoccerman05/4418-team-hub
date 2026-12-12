// Public content only. Never paste private calendar event data here.
// After changing dates, run: node scripts/write-family-calendar.mjs
export const updated = '2026-12-08';
const meeting = (day) => ({
  id: 'lab-' + day, type: 'meeting', title: 'Team meeting',
  start: day + 'T18:00:00-07:00', end: day + 'T21:00:00-07:00',
  location: 'STEM School Highlands Ranch · lab entrance'
});
const labLocation = 'STEM School Highlands Ranch · lab entrance';
const buildMeeting = (day, start, end, title = 'Build season meeting') => {
  // Build season starts before and ends after the 2027 Mountain DST change.
  const offset = day < '2027-03-14' ? '-07:00' : '-06:00';
  return { id: 'build-' + day, type: 'meeting', title,
    start: day + 'T' + start + ':00' + offset, end: day + 'T' + end + ':00' + offset,
    location: labLocation };
};
const buildDates = [];
for (const date = new Date('2027-01-11T12:00:00Z'); date <= new Date('2027-04-06T12:00:00Z'); date.setUTCDate(date.getUTCDate() + 1)) {
  const day = date.toISOString().slice(0, 10), weekday = date.getUTCDay();
  // School closures, including spring break, and Heartland travel/competition.
  if (day === '2027-01-18' || day === '2027-02-15' ||
      (day >= '2027-03-15' && day <= '2027-03-20')) continue;
  if (weekday === 6) buildDates.push(buildMeeting(day, '09:00', '16:00'));
  else if ([1, 2, 4, 5].includes(weekday)) buildDates.push(buildMeeting(day, '17:30', '21:00'));
}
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
  buildMeeting('2027-01-10', '09:00', '15:00', 'Kickoff planning meeting'),
  ...buildDates,
  {
    id: 'heartland-load-in-2027', type: 'logistics', title: 'Heartland load-in (tentative)', allDay: true,
    start: '2027-03-17', end: '2027-03-18', location: 'Mill Valley High School · Shawnee, KS',
    note: 'Load-in time and crew details are not confirmed.',
    url: 'https://frc-events.firstinspires.org/2027/ksla'
  },
  {
    id: 'heartland-2027', type: 'milestone', title: 'Heartland Regional', allDay: true,
    start: '2027-03-17', end: '2027-03-21', location: 'Mill Valley High School · Shawnee, KS',
    note: 'Planned team event. Check back for confirmation and travel details.',
    url: 'https://frc-events.firstinspires.org/2027/ksla'
  },
  {
    id: 'denver-load-in-2027', type: 'logistics', title: 'Denver load-in (tentative)', allDay: true,
    start: '2027-04-07', end: '2027-04-08', location: 'Ritchie Center · University of Denver',
    note: 'Load-in time and crew details are not confirmed.',
    url: 'https://frc-events.firstinspires.org/2027/code'
  },
  {
    id: 'denver-2027', type: 'milestone', title: 'Denver Regional', allDay: true,
    start: '2027-04-07', end: '2027-04-11', location: 'Ritchie Center · University of Denver',
    note: 'Dates listed by FIRST. Team arrival and meal logistics will follow.',
    url: 'https://frc-events.firstinspires.org/2027/code'
  }
].sort((a, b) => a.start.localeCompare(b.start));

const mountainDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit'
});
export function isUpcoming(event, now = new Date()) {
  if (!event.allDay) return now.getTime() <= Date.parse(event.end || event.start);
  const parts = Object.fromEntries(mountainDay.formatToParts(now).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-') < event.end;
}
