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


test('Pages command leaves static assets intact without a manifest and rejects malformed input before writing', async () => {
  const { mkdtemp, mkdir, writeFile, readFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const cwd = await mkdtemp(join(tmpdir(), 'reviewed-families-'));
  const out = file => join(cwd, 'dist/families', file);
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/apply-reviewed-families-pages.mjs', import.meta.url))], { cwd, encoding: 'utf8' });
  const manifest = join(cwd, 'config/families-public-reviewed.json');
  try {
    await mkdir(join(cwd, 'dist/families'), { recursive: true });
    await mkdir(join(cwd, 'config'));
    await writeFile(out('dates.mjs'), 'original dates');
    await writeFile(out('4418-family-schedule.ics'), 'original calendar');
    assert.equal(run().status, 0);
    assert.equal(await readFile(out('dates.mjs'), 'utf8'), 'original dates');
    await writeFile(manifest, JSON.stringify({...payload, extra: 'unreviewed field'}));
    assert.notEqual(run().status, 0);
    assert.equal(await readFile(out('dates.mjs'), 'utf8'), 'original dates');
    assert.equal(await readFile(out('4418-family-schedule.ics'), 'utf8'), 'original calendar');
    await writeFile(manifest, JSON.stringify(payload));
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    const expected = prepareReviewedPagesArtifact(payload);
    assert.equal(await readFile(out('dates.mjs'), 'utf8'), expected['families/dates.mjs']);
    assert.equal(await readFile(out('4418-family-schedule.ics'), 'utf8'), expected['families/4418-family-schedule.ics']);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
