import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareReviewedPagesArtifact } from '../scripts/families-reviewed-pages-artifact.mjs';

const start = '2027-01-11T23:30:00.000Z', end = '2027-01-12T02:30:00.000Z';
const revised = { id:'build-2027-01-11', title:'Build meeting moved', start, end, location:'School lab entrance' };
const payload = { revision:4, updatedDay:'2026-12-20', changes:[revised] };
const decode = files => import('data:text/javascript;base64,' + Buffer.from(files['families/dates.mjs']).toString('base64'));

test('staged Pages artifact keeps kickoff and Sunday and updates old UID exactly once', async () => {
  const files = prepareReviewedPagesArtifact(payload);
  const { dates } = await decode(files);
  const ics = files['families/4418-family-schedule.ics'];
  assert.equal(dates.filter(event => event.id === revised.id).length, 1);
  assert.equal(dates.find(event => event.id === revised.id).start, start);
  assert.equal(dates.find(event => event.id === 'kickoff-2027').title,'Team kickoff');
  assert.equal(dates.find(event => event.id === 'build-2027-01-10').title,'Kickoff planning meeting');
  assert.equal((ics.match(/UID:build-2027-01-11@frc4418.org/g) ?? []).length,1);
  assert.match(ics,/SUMMARY:Build meeting moved/);
});
test('private input and kickoff overrides fail closed; cancellation drops both artefacts', async () => {
  assert.throws(() => prepareReviewedPagesArtifact({...payload,changes:[{...revised,roster:['student']}]}),/public-only/);
  assert.throws(() => prepareReviewedPagesArtifact({...payload,changes:[{...revised,id:'kickoff-2027'}]}),/not managed/);
  const files = prepareReviewedPagesArtifact({...payload,changes:[{...revised,cancelled:true}]});
  assert.equal((await decode(files)).dates.some(e => e.id === revised.id),false);
  assert.doesNotMatch(files['families/4418-family-schedule.ics'],/UID:build-2027-01-11@frc4418.org/);
});
