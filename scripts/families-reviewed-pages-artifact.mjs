// Offline Pages build adapter: accepts a reviewed PUBLIC payload only.
import { renderSnapshotArtifacts } from './families-publish-preview.mjs';
import { dates } from '../public/families/dates.mjs';

function keysExactly(row, required, optional = []) {
  if (!row || typeof row !== 'object' || Array.isArray(row) ||
      required.some(key => !Object.hasOwn(row, key)) ||
      Object.keys(row).some(key => !required.includes(key) && !optional.includes(key))) {
    throw new Error('Expected a reviewed public-only snapshot; private fields are not accepted');
  }
}

function publicText(value, max) {
  if (typeof value !== 'string' || value.trim() !== value || !value.length ||
      value.length > max || /[\x00-\x1f\x7f]|https?:|@/i.test(value)) {
    throw new Error('Invalid reviewed public text');
  }
}
function instant(value) {
  if (typeof value !== 'string') throw new Error('Invalid reviewed public time');
  const time = new Date(value);
  if (!Number.isFinite(+time) || time.toISOString() !== value) {
    throw new Error('Invalid reviewed public time; canonical UTC required');
  }
}

// Keeps the existing public catalogue as fallback, never imports Attendance.
// A reviewed change can replace or remove an existing timed meeting by its
// current public ID; no match by title/date, and no duplicate calendar entries.
export function prepareReviewedPagesArtifact(payload, baseline = dates) {
  keysExactly(payload, ['revision', 'updatedDay', 'changes']);
  if (!Array.isArray(payload.changes) || payload.changes.length > 250) {
    throw new Error('Invalid reviewed changes');
  }
  const known = new Map(baseline.map(event => [event.id, event]));
  const changed = new Set();
  const rows = payload.changes.map(change => {
    keysExactly(change, ['id', 'title', 'start', 'end'], ['location', 'cancelled']);
    const { id, title, start, end, location, cancelled } = change;
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/.test(id) || changed.has(id)) {
      throw new Error('Invalid or duplicate public calendar ID');
    }
    const prior = known.get(id);
    // Protect major event cards, including required kickoff, and the separately
    // labelled Sunday follow-up; this pilot adapter changes regular meetings only.
    if ((prior && (prior.type !== 'meeting' || prior.allDay || id === 'build-2027-01-10')) ||
        (!prior && (!/^meeting-[a-z0-9-]{12,64}$/.test(id) || cancelled))) {
      throw new Error('This public event is not managed by the pilot publisher');
    }
    if (cancelled !== undefined && typeof cancelled !== 'boolean') throw new Error('Invalid cancellation');
    publicText(title, 100);
    if (location !== undefined) publicText(location, 180);
    instant(start);
    instant(end);
    if (end <= start) throw new Error('Meeting end must follow start');
    changed.add(id);
    return { event: { id, title, start, end, location }, cancelled };
  });
  return renderSnapshotArtifacts(rows, payload.updatedDay, payload.revision,
    baseline.filter(event => !changed.has(event.id)));
}
