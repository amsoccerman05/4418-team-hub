import { readFile, writeFile, mkdtemp, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareReviewedPagesArtifact } from './families-reviewed-pages-artifact.mjs';

// Called only after the ordinary Pages build. No credentials or network access.
let input;
try {
  input = await readFile('config/families-public-reviewed.json', 'utf8');
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
if (input !== undefined) {
  if (Buffer.byteLength(input) > 250_000) throw new Error('Public snapshot too large');
  const outputs = prepareReviewedPagesArtifact(JSON.parse(input));
  const out = 'dist/families';
  if (!(await stat(out)).isDirectory()) throw new Error('Build Pages before applying snapshot');
  const staging = await mkdtemp(join('dist', '.families-stage-'));
  try {
    const files = ['dates.mjs', '4418-family-schedule.ics'];
    for (const file of files) await writeFile(join(staging, file), outputs['families/' + file]);
    // A failure aborts the workflow; Pages upload can only receive a successful pair.
    for (const file of files) await rename(join(staging, file), join(out, file));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
