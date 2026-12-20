// Non-production snapshot model. No backend connections or deployment entry points.
import { dates } from '../public/families/dates.mjs';
import { familyCalendar } from './write-family-calendar.mjs';

function assertMentor(actor) {
  if (actor?.active !== true || actor.role !== 'mentor') throw new Error('Mentor access required');
}
export function selectableMeetings(actor, meetings) {
  assertMentor(actor);
  return meetings.map(({ id, start, end }) => ({ id, start, end }));
}
function instant(input) {
  if (typeof input !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/.test(input) ||
      !Number.isFinite(Date.parse(input))) throw new Error('Invalid meeting time');
  return new Date(input).toISOString();
}
function publicText(input, size) {
  if (typeof input !== 'string' || !input.trim() || input.length > size ||
      /[\x00-\x1f\x7f]|https?:|@/i.test(input)) throw new Error('Invalid public text');
  return input.trim();
}
export function previewPublication(actor, meeting, publicInput, existing) {
  assertMentor(actor);
  if (!meeting?.id || (existing && existing.sourceMeetingId !== meeting.id)) throw new Error('Wrong meeting');
  // publicId is provided by a server-side mapping; never use the private meeting ID as the UID.
  const id = existing?.event.id ?? publicInput.publicId;
  if (typeof id !== 'string' || !/^meeting-[a-z0-9-]{12,64}$/.test(id)) throw new Error('Invalid public ID');
  const start = instant(meeting.start), end = instant(meeting.end);
  if (end <= start) throw new Error('Meeting end must follow start');
  const event = { id, type: 'meeting', title: publicText(publicInput.title, 100), start, end };
  if (publicInput.location?.trim()) event.location = publicText(publicInput.location, 180);
  return { sourceMeetingId: meeting.id, expectedRevision: existing?.revision ?? 0, event };
}
export function applyPreview(actor, meeting, publicInput, preview, existing, acknowledged) {
  assertMentor(actor);
  if (acknowledged !== true) throw new Error('Explicit confirmation required');
  if (existing && existing.sourceMeetingId !== preview.sourceMeetingId) throw new Error('Wrong meeting');
  if (preview.expectedRevision !== (existing?.revision ?? 0)) throw new Error('Preview is stale');
  const current = previewPublication(actor, meeting, publicInput, existing);
  if (JSON.stringify(current) !== JSON.stringify(preview)) throw new Error('Preview changed');
  return { sourceMeetingId: current.sourceMeetingId, revision: current.expectedRevision + 1, event: current.event };
}
export function cancelPublication(actor, existing, acknowledged) {
  assertMentor(actor);
  if (acknowledged !== true) throw new Error('Explicit confirmation required');
  return { ...existing, revision: existing.revision + 1, cancelled: true };
}
export function buildSnapshot(publications, updatedDay, baseline = dates) {
  const ids = new Set(baseline.map(event => event.id));
  const events = [...baseline];
  for (const row of publications) {
    const { id, title, start, end, location } = row.event;
    if (ids.has(id)) throw new Error('Duplicate calendar UID');
    ids.add(id);
    if (row.cancelled) continue;
    const event = { id, type: 'meeting', title, start, end };
    if (location) event.location = location;
    events.push(event);
  }
  events.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { events, ics: familyCalendar(events, updatedDay) };
}
