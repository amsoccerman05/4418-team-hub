import { dates, updated, isUpcoming } from './dates.mjs';

const zone = 'America/Denver';
const dayFormat = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: zone });
const shortFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: zone });
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
const localNoon = date => new Date(date + 'T12:00:00-06:00');
const by = id => document.getElementById(id);

function displayDate(event) {
  if (event.allDay) return shortFormat.formatRange(localNoon(event.start), new Date(localNoon(event.end).getTime() - 86400000)) + ', ' + event.start.slice(0, 4);
  const start = new Date(event.start);
  const time = event.end ? clock.formatRange(start, new Date(event.end)) : clock.format(start);
  return dayFormat.format(start) + ' · ' + time + ' MT';
}
function append(parent, tag, value, className) {
  const node = document.createElement(tag);
  node.textContent = value;
  if (className) node.className = className;
  parent.append(node);
  return node;
}
function feature(id, event, fallback) {
  const parent = by(id);
  parent.querySelector('p').remove();
  if (!event) { append(parent, 'p', fallback); return; }
  append(parent, 'p', event.title, 'event-title');
  append(parent, 'p', displayDate(event), 'event-date');
  if (event.location) append(parent, 'p', event.location);
  if (event.note) append(parent, 'p', event.note, 'muted');
  if (event.url) append(parent, 'a', 'Official event info').href = event.url;
}
const upcoming = dates.filter(event => isUpcoming(event));
const meetings = upcoming.filter(event => event.type === 'meeting');
feature('next-meeting', meetings[0], 'No new meeting is posted yet. Check team updates before heading in.');
feature('next-milestone', upcoming.find(event => event.type === 'milestone'), 'No new major date is posted yet.');

if (upcoming.length) by('no-dates').hidden = true;
for (const event of upcoming) {
  const row = append(by('upcoming'), 'li', '');
  const heading = event.url ? append(row, 'a', event.title) : append(row, 'strong', event.title);
  if (event.url) heading.href = event.url;
  append(row, 'span', displayDate(event) + (event.location ? ' · ' + event.location : ''));
  if (event.type === 'logistics' && event.note) append(row, 'span', event.note, 'muted');
}
by('updated').textContent = 'Dates checked ' + shortFormat.format(localNoon(updated)) + ', ' + updated.slice(0, 4);
if (navigator.clipboard?.writeText) {
  by('copy-feed').hidden = false;
  by('copy-feed').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(by('feed-url').value); by('copy-status').textContent = 'Link copied.'; }
    catch { by('feed-url').select(); by('copy-status').textContent = 'Select and copy the calendar URL.'; }
  });
}
