import { useEffect, useState } from 'react';
import { supabase } from '../attendance/service';
import { FamiliesNoticeEditor, type ScheduleNotice } from './FamiliesNoticeEditor';
import './families-copy-editor.css';

const fields = [
  ['title', 'Page title', 'Family schedule'],
  ['intro', 'Opening text', 'Meeting times, competition dates, and volunteer signups.'],
  ['offseason', 'Offseason meetings', 'Tuesdays, 6–9 p.m.'],
  ['season', 'Competition-season meetings', 'Mon, Tue, Thu, Fri: 5:30–9 p.m.\nSat: 9 a.m.–4 p.m.'],
  ['pickup', 'Pick-up and drop-off', 'STEM School Highlands Ranch, lab entrance.'],
  ['volunteer', 'Meeting volunteer note', 'Meetings: We need another adult in the room.'],
  ['meals', 'Meal volunteer intro', 'Sign up online for Saturday lunches. For Heartland or Denver meals, email us using the links below.'],
] as const;
type Key = typeof fields[number][0];
type Texts = Record<Key, string>;
type Snapshot = { revision: number; texts: Partial<Texts>; notice_revision?: number; notice?: ScheduleNotice };
const defaults = Object.fromEntries(fields.map(([key, , value]) => [key, value])) as Texts;

export function FamiliesCopyEditor({ userId }: { userId: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'denied' | 'error'>('loading');
  const [reload, setReload] = useState(0);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState<{revision: number; value: ScheduleNotice | null}>({revision: 0, value: null});
  const [saved, setSaved] = useState(defaults);
  const [text, setText] = useState(defaults);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const changed = fields.some(([key]) => text[key] !== saved[key]);
  const resetState = () => { setPreview(false); setStale(false); setMessage(''); setProblem(''); };
  useEffect(() => {
    const controller = new AbortController();
    const client = supabase;
    if (!client) { setState('error'); return; }
    setState('loading');
    void (async () => {
      try {
        const profile = await client.from('profiles').select('role,active').eq('id', userId).abortSignal(controller.signal).single();
        if (controller.signal.aborted) return;
        if (profile.error) { setState('error'); return; }
        if (!profile.data?.active || profile.data.role !== 'mentor') { setState('denied'); return; }
        const response = await client.rpc('families_read_copy').abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        const data = response.data as Snapshot | null;
        if (response.error || !data || !Number.isInteger(data.revision)) { setState('error'); return; }
        const current = { ...defaults, ...data.texts };
        setSaved(current); setText(current); setRevision(data.revision);
        setNotice({ revision: data.notice_revision ?? 0, value: data.notice ?? null });
        resetState(); setState('ready');
      } catch { if (!controller.signal.aborted) setState('error'); }
    })();
    return () => controller.abort();
  }, [userId, reload]);

  async function publish() {
    if (!supabase || busy || !preview || stale || !changed) return;
    const clean = Object.fromEntries(fields.map(([key]) => [key, text[key].trim()])) as Texts;
    if (fields.some(([key]) => !clean[key])) { setProblem('Fill in each text field before publishing.'); return; }
    setBusy(true); setProblem(''); setMessage('');
    try {
      const { data, error } = await supabase.rpc('families_publish_copy', { expected_revision: revision, new_texts: clean }).abortSignal(AbortSignal.timeout(15000));
      if (error) {
        if (error.code === '42501') { setState('denied'); return; }
        setStale(true);
        setProblem(error.code === '40001'
          ? 'Someone else published changes. Copy any wording you want to keep, then reload the published text.'
          : 'Publishing could not be confirmed. Copy any wording you want to keep, then reload before retrying.');
        return;
      }
      const current = data as Snapshot | null;
      if (!current || !Number.isInteger(current.revision)) {
        setStale(true); setProblem('Publishing could not be confirmed. Reload before retrying.'); return;
      }
      setRevision(current.revision); setSaved(clean); setText(clean); setPreview(false); setMessage('Published to the Families page.');
    } catch {
      setStale(true); setProblem('Publishing could not be confirmed. Reload before retrying.');
    } finally { setBusy(false); }
  }

  return <section className="families-copy-editor">
    <h1>Families page text</h1>
    <p>Changes are public after you publish. Don’t include student names, personal contact details, or private meeting links. Calendar dates, downloads, and links aren’t edited here.</p>
    {state === 'loading' && <p role="status">Loading published text…</p>}
    {state === 'denied' && <p role="alert">An active Mentor account is required to publish Families page text.</p>}
    {state === 'error' && <p role="alert">Couldn’t load the editor. <button type="button" onClick={() => setReload(n => n + 1)}>Try again</button></p>}
    {state === 'ready' && <>
      <FamiliesNoticeEditor initial={notice} onDenied={() => setState('denied')} onReload={() => setReload(n => n + 1)} />
      <form onSubmit={event => { event.preventDefault(); setPreview(true); setMessage(''); }}>
        <fieldset disabled={busy || preview}>
          <legend>Page wording</legend>
          {fields.map(([key, label]) => <label key={key}>{label}
            {key === 'title'
              ? <input required maxLength={100} value={text[key]} onChange={e => setText({ ...text, [key]: e.target.value })} />
              : <textarea required maxLength={600} rows={2} value={text[key]} onChange={e => setText({ ...text, [key]: e.target.value })} />}
          </label>)}
          <button type="submit" disabled={!changed || stale}>Preview changes</button>
          <button type="button" disabled={!changed || stale} onClick={() => { resetState(); setText(saved); }}>Discard changes</button>
        </fieldset>
      </form>
      {preview && <section className="families-copy-preview" aria-label="Preview changes">
        <h2>Preview</h2>
        <p>Review this wording before making it public.</p>
        <dl>{fields.map(([key,label]) => <div key={key}><dt>{label}</dt><dd>{text[key]}</dd></div>)}</dl>
        <button type="button" disabled={busy || stale} onClick={() => void publish()}>{busy ? 'Publishing…' : 'Publish to Families page'}</button>
        <button type="button" disabled={busy} onClick={() => setPreview(false)}>Back to edit</button>
      </section>}
      {problem && <p role="alert">{problem}</p>}
      {stale && <button type="button" onClick={() => setReload(n => n + 1)}>Reload published text</button>}
      {message && <p role="status">{message}</p>}
    </>}
    <p><a href="./families/" target="_blank" rel="noreferrer">Open the public Families page</a></p>
  </section>;
}
