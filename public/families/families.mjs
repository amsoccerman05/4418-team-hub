import { isUpcoming } from './dates.mjs';
const feed = 'https://tuxwavmjvjfhmaddchtr.supabase.co/functions/v1/family-calendar';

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
  for (const node of [...parent.children]) if (node.tagName !== 'H2') node.remove();
  if (!event) { append(parent, 'p', fallback); return; }
  append(parent, 'p', event.title, 'event-title');
  append(parent, 'p', displayDate(event), 'event-date');
  if (event.location) append(parent, 'p', event.location);
  if (event.note) append(parent, 'p', event.note, 'muted');
  if (event.url) append(parent, 'a', 'Official event info').href = event.url;
}
function render(dates) {
  const upcoming = dates.filter(event => isUpcoming(event));
  const teamMeeting = upcoming.find(event => event.type === 'meeting' || event.id === 'kickoff-2027');
  feature('next-meeting', teamMeeting, 'No new meeting is posted yet. Check team updates before heading in.');
  feature('next-milestone', upcoming.find(event => event.type === 'milestone' && event.id !== teamMeeting?.id), 'No new major date is posted yet.');
  by('upcoming').replaceChildren();
  by('no-dates').hidden = upcoming.length > 0;
  for (const event of upcoming) {
    const row = append(by('upcoming'), 'li', '');
    const heading = event.url ? append(row, 'a', event.title) : append(row, 'strong', event.title);
    if (event.url) heading.href = event.url;
    append(row, 'span', displayDate(event) + (event.location ? ' · ' + event.location : ''));
    if (event.optional) append(row, 'span', 'Optional', 'muted');
    if ((event.type === 'logistics' || event.id === 'kickoff-2027') && event.note) append(row, 'span', event.note, 'muted');
  }
}
async function refreshSchedule() {
  try {
    const response = await fetch(feed+'?format=json',{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw new Error('Unavailable');
    const {dates} = await response.json();
    if (!Array.isArray(dates)) throw new Error('Invalid schedule');
    render(dates);
    by('updated').textContent = 'Live from Team Hub · checked '+clock.format(new Date())+' MT';
  } catch {
    by('updated').textContent = 'Live calendar unavailable · refresh or check with team leadership';
    by('no-dates').hidden = false;
    by('no-dates').textContent = 'Live schedule temporarily unavailable. Refresh or contact team leadership before heading in.';
    by('upcoming').replaceChildren();
    feature('next-meeting', null, 'Live meeting time unavailable.');
    feature('next-milestone', null, 'Live event dates unavailable.');
  }
}
void refreshSchedule();
setInterval(refreshSchedule, 60000);
if (navigator.clipboard?.writeText) {
  by('copy-feed').hidden = false;
  by('copy-feed').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(by('feed-url').value); by('copy-status').textContent = 'Link copied.'; }
    catch { by('feed-url').select(); by('copy-status').textContent = 'Select and copy the calendar URL.'; }
  });
}
