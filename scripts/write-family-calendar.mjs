import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { dates, updated } from '../public/families/dates.mjs';

const escapeText = s => s.replaceAll('\\','\\\\').replaceAll('\n','\\n').replaceAll(';','\\;').replaceAll(',','\\,');
const utc = s => new Date(s).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const dateOnly = s => s.replaceAll('-', '');
function fold(line) {
  let out = '', size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > 75) { out += '\r\n '; size = 1; }
    out += char;
    size += bytes;
  }
  return out;
}
export function familyCalendar(events = dates, updatedDay = updated) {
  const stamp = dateOnly(updatedDay) + 'T000000Z';
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//FRC 4418 IMPULSE//Family Schedule//EN','CALSCALE:GREGORIAN','X-WR-CALNAME:4418 Family Schedule','X-WR-TIMEZONE:America/Denver'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT','UID:' + e.id + '@frc4418.org','DTSTAMP:' + stamp,
      (e.allDay ? 'DTSTART;VALUE=DATE:' + dateOnly(e.start) : 'DTSTART:' + utc(e.start)));
    if (e.end) lines.push(e.allDay ? 'DTEND;VALUE=DATE:' + dateOnly(e.end) : 'DTEND:' + utc(e.end));
    lines.push('SUMMARY:' + escapeText(e.title));
    if (e.location) lines.push('LOCATION:' + escapeText(e.location));
    if (e.note) lines.push('DESCRIPTION:' + escapeText(e.note));
    if (e.url) lines.push('URL:' + e.url);
    lines.push('END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const target = new URL('../public/families/4418-family-schedule.ics', import.meta.url);
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== familyCalendar()) throw new Error('Family calendar is out of date');
  } else {
    writeFileSync(target, familyCalendar());
  }
}
