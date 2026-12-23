// Non-production snapshot model. No backend connections or deployment entry points.
import { dates, isUpcoming } from '../public/families/dates.mjs';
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

const escapeHtml = text => String(text).replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

// Demonstration only. The live authenticated Hub does not import this renderer.
export function renderMentorMock(actor, meetings, preview) {
  const opts = selectableMeetings(actor, meetings)
    .map(meeting => '<option value="' + escapeHtml(meeting.id) + '">' + escapeHtml(meeting.start) + '</option>')
    .join('');
  const event = preview?.event;
  return '<h1>Families calendar preview</h1><p>Mock only. Nothing is published.</p>' +
    '<label>Meeting <select>' + opts + '</select></label>' +
    '<label>Public title <input maxlength="100"></label>' +
    '<label>Public location <input maxlength="180"></label>' +
    '<button type="button">Preview</button>' +
    (event ? '<section aria-label="Public preview"><h2>' + escapeHtml(event.title) + '</h2><p>' +
      [event.start, event.end, event.location].filter(Boolean).map(escapeHtml).join(' · ') +
      '</p><button type="button">Confirm public schedule update</button></section>' : '');
}

// Prepare both files together for a disposable artifact, never upload or hand
// either output to Pages independently. The path names intentionally match live.
export function renderSnapshotArtifacts(publications, updatedDay, revision, baseline = dates) {
  if (!Number.isSafeInteger(revision) || revision < 1 || !/^\d{4}-\d\d-\d\d$/.test(updatedDay)) {
    throw new Error('A valid reviewed snapshot revision and date are required');
  }
  const snapshot = buildSnapshot(publications, updatedDay, baseline);
  return Object.freeze({
    'families/dates.mjs': 'const mountainDay = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit" });\n' +
      'export ' + isUpcoming.toString() + '\n' +
      'export const updated = ' + JSON.stringify(updatedDay) + ';\n' +
      'export const revision = ' + revision + ';\n' +
      'export const dates = ' + JSON.stringify(snapshot.events) + ';\n',
    'families/4418-family-schedule.ics': snapshot.ics
  });
}
