import test from 'node:test';
import assert from 'node:assert/strict';
import { selectableMeetings, previewPublication, applyPreview, cancelPublication, buildSnapshot, renderMentorMock, renderSnapshotArtifacts } from '../scripts/families-publish-preview.mjs';
const mentor = {role:'mentor',active:true};
const internal = {id:'private-record',start:'2027-01-09T09:00:00-07:00',end:'2027-01-09T16:00:00-07:00',notes:'internal-only', roster:['student-only']};
const input = {publicId:'meeting-abc123456789',title:'Workshop',location:'School lab entrance',notes:'should-not-publish'};
test('mentor-only selection and preview; explicit confirmation uses same sanitized source for both outputs', () => {
  assert.throws(() => selectableMeetings({role:'student',active:true}, [internal]), /Mentor/);
  assert.throws(() => previewPublication({role:'mentor',active:false},internal,input), /Mentor/);
  assert.deepEqual(Object.keys(selectableMeetings(mentor,[internal])[0]), ['id','start','end']);
  const preview = previewPublication(mentor,internal,input);
  assert.throws(() => applyPreview(mentor,internal,input,preview,null,false),/confirmation/);
  assert.throws(() => applyPreview(mentor,internal,{...input,title:'Different'},preview,null,true),/changed/);
  const publication = applyPreview(mentor,internal,input,preview,null,true);
  const snapshot = buildSnapshot([publication],'2026-12-20',[]);
  assert.equal(snapshot.events[0].title,'Workshop');
  assert.match(snapshot.ics,/SUMMARY:Workshop\r\nLOCATION:School lab entrance/);
  assert.doesNotMatch(JSON.stringify(snapshot),/private-record|internal-only|student-only|should-not-publish/);
});
test('update retains UID, stale revision fails, and explicit cancellation removes it from both views', () => {
  const p = previewPublication(mentor,internal,input);
  const record = applyPreview(mentor,internal,input,p,null,true);
  const edited = {...input,title:'Updated',publicId:'meeting-different12345'};
  const next = previewPublication(mentor,internal,edited,record);
  assert.equal(next.event.id,p.event.id);
  assert.throws(() => applyPreview(mentor,internal,input,p,record,true),/stale/);
  const second = applyPreview(mentor,internal,edited,next,record,true);
  const cancelled = buildSnapshot([cancelPublication(mentor,second,true)],'2026-12-20',[]);
  assert.deepEqual(cancelled.events,[]);
  assert.doesNotMatch(cancelled.ics,/BEGIN:VEVENT/);
});

test('mock shows confirmation only after preview and artifacts load at legacy filenames', async () => {
  assert.doesNotMatch(renderMentorMock(mentor,[internal]),/Confirm public/);
  const p = previewPublication(mentor,internal,{...input,title:'<b>Workshop</b>'});
  const html = renderMentorMock(mentor,[internal],p);
  assert.match(html,/Confirm public schedule update/);
  assert.match(html,/&lt;b&gt;Workshop&lt;\/b&gt;/);
  assert.doesNotMatch(html,/internal-only|student-only/);
  const row = applyPreview(mentor,internal,{...input,title:'<b>Workshop</b>'},p,null,true);
  const files = renderSnapshotArtifacts([row],'2026-12-20',3,[]);
  const moduleBytes = files['families/dates.mjs'];
  const { dates: generated, revision, isUpcoming } = await import('data:text/javascript;base64,' + Buffer.from(moduleBytes).toString('base64'));
  assert.equal(revision,3);
  assert.equal(generated[0].title,'<b>Workshop</b>');
  assert.equal(isUpcoming(generated[0],new Date('2027-01-09T15:00Z')),true);
  assert.match(files['families/4418-family-schedule.ics'], /SUMMARY:<b>Workshop<\/b>/);
  assert.doesNotMatch(JSON.stringify(files),/private-record|internal-only|student-only/);
});
